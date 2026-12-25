import { exec, terminals } from "herdr";
import { exists } from "fs/promises";
import { antigravityEntries, antigravitySessions, readAntigravityLines } from "./antigravity.js";
import { readFrom } from "./database.js";
import { devinDatabase } from "./devin.js";
import { readRecords, recordsAreOn, removeRecords } from "./permission-records.js";
import { droidProject } from "./droid.js";
import { projectFolder } from "./transcript.js";

const openStates = ["pending", "in_progress"];

export const tooLong = "a request too long to read";

const openLines = String.raw`
use strict;
my ($folder, $since, $tail, $longest) = (shift, shift, 4_000_000, 1_000_000);
my $newest = sub { my ($most, @paths) = @_; my @sorted = sort { (stat $b)[9] <=> (stat $a)[9] } @paths; splice(@sorted, 0, $most) };
opendir(my $names, $folder) or exit;
my @sessions = $newest->(3, map { "$folder/$_" } grep { /\.jsonl$/ } readdir $names);
my @helpers;
for my $session (@sessions) {
  my $own = substr($session, 0, -6) . "/subagents";
  opendir(my $files, $own) or next;
  push @helpers, map { "$own/$_" } grep { /^agent-.*\.jsonl$/ } readdir $files;
}
my (%answered, %ended, @asked);
for my $path (@sessions, $newest->(50, @helpers)) {
  open(my $file, "<", $path) or next;
  my $size = -s $file;
  seek $file, $size > $tail ? $size - $tail : 0, 0;
  <$file> if $size > $tail;
  while (my $line = <$file>) {
    if (my @done = $line =~ /"tool_use_id":"([^"]+)"/g) {
      my @times = $since ? $line =~ /"timestamp":"([^"\\]+)"/g : ();
      my ($at) = reverse sort @times;
      $at //= "9999-01-01T00:00:00Z";
      for my $id (@done) {
        $answered{$id} = 1;
        $ended{$id} = $at if $since && $at ge $since;
      }
    }
    next if index($line, '"type":"tool_use"') < 0;
    push @asked, length $line <= $longest ? $line : map { qq({"message":{"content":[{"type":"tool_use","id":"$_","name":"${tooLong}"}]}}) } $line =~ /"type":"tool_use","id":"([^"]+)"/g;
  }
}
for my $line (@asked) {
  my @ids = $line =~ /"type":"tool_use","id":"([^"]+)"/g;
  chomp $line;
  my $ends = join ",", map { qq("$_":"$ended{$_}") } grep { $ended{$_} } @ids;
  print qq({"ended":{$ends},"line":$line}\n) if $ends;
  next if @ids && !grep { !$answered{$_} } @ids;
  print "$line\n";
}
print join("\n", "", map { qq("$_") } sort keys %answered), "\n";`;

function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
};

export const requestKey = ({ name, input }) => `${name} ${stable(input)}`;

const toolsOf = (line) => (Array.isArray(line.message?.content) ? line.message.content : []).filter((block) => block.type === "tool_use").map(({ id, name, input }) => ({ id, name, input: input ?? {} }));

async function readLines(folder, since = "") {
  const output = await exec("perl", ["-e", openLines, folder, since]);
  const lines = output.stdout.split("\n").map(parsed).filter(Boolean);
  const answered = new Set(lines.filter((line) => typeof line === "string"));
  return {
    open: lines.filter((line) => !line.ended).flatMap(toolsOf).filter(({ id }) => !answered.has(id)),
    ended: lines.filter((entry) => entry.ended).flatMap(({ ended, line }) => toolsOf(line).filter((tool) => ended[tool.id]).map((tool) => ({ key: requestKey(tool), time: Date.parse(ended[tool.id]) }))),
  };
}

const openInFiles = async (folder) => (await readLines(folder)).open;

async function openInClaude({ folder, address }) {
  const process = terminals().find((terminal) => terminal.address === address)?.foreground?.pid;
  const found = recordsAreOn() ? await readRecords(folder) : [];
  if (found.some((record) => record.isUnreadable && record.process === process)) throw new Error("A request of this bot can't be read");
  const records = found.filter((record) => !record.isUnreadable);
  const since = records.length ? new Date(Math.min(...records.map(({ time }) => time))).toISOString() : "";
  const { open, ended } = await readLines(projectFolder(folder), since);
  const isOver = (record) => !record.isCurrent || ended.some(({ key, time }) => key === requestKey(record) && time >= record.time);
  await removeRecords(records.filter(isOver).map(({ path }) => path));
  const current = records.filter((record) => !isOver(record) && record.process === process);
  const written = new Set(open.map(requestKey));
  const kept = new Map(current.map((record) => [requestKey(record), record.id]));
  const added = current.filter((record) => !written.has(requestKey(record)));
  return [...open.map((tool) => ({ ...tool, id: kept.get(requestKey(tool)) ?? tool.id })), ...added.map(({ id, name, input }) => ({ id, name, input, isRecord: true }))];
}

async function openInDevin(folder) {
  if (!(await exists(devinDatabase()))) return [];
  const rows = await readFrom(devinDatabase())`
    select tool_call_id as id, tool_call_json as call, tool_call_update_json as changed from tool_call_state
    where session_id = (select id from sessions where working_directory = ${folder} and hidden = 0 order by last_activity_at desc limit 1)
    order by rowid desc limit 50`;
  return rows.map(({ id, call, changed }) => {
    const changes = Object.entries(parsed(changed) ?? {}).filter(([, value]) => value !== null);
    return { ...parsed(call), ...Object.fromEntries(changes), id };
  }).filter(({ status }) => openStates.includes(status)).map(({ id, kind, rawInput }) => ({ id, name: kind ?? "", input: rawInput ?? {} }));
}

// A result doesn't say which of the calls of one answer it is for, so all of them stay open until the last result.
async function openInAntigravity(folder) {
  const [lines = []] = await readAntigravityLines(await antigravitySessions(folder, 1), 200);
  const entries = antigravityEntries(lines);
  const last = entries.findLastIndex((entry) => entry.type === "assistant" || typeof entry.message?.content === "string");
  const ended = entries.slice(last + 1).flatMap(({ message }) => message.content).filter((block) => block.type === "tool_result");
  const tools = last < 0 ? [] : toolsOf(entries[last]);
  return ended.length < tools.length ? tools : [];
}

export async function readOpenTools({ agent, folder, address }) {
  if (agent === "antigravity") return openInAntigravity(folder);
  if (agent === "devin") return openInDevin(folder);
  if (agent === "droid") return openInFiles(droidProject(folder));
  return openInClaude({ folder, address });
}
