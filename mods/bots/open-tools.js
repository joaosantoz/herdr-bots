import { exec } from "herdr";
import { exists } from "fs/promises";
import { readFrom } from "./database.js";
import { devinDatabase } from "./devin.js";
import { droidProject } from "./droid.js";
import { projectFolder } from "./transcript.js";

const openStates = ["pending", "in_progress"];

export const tooLong = "a request too long to read";

const openLines = String.raw`
use strict;
my ($folder, $tail, $longest) = (shift, 4_000_000, 1_000_000);
my $newest = sub { my ($most, @paths) = @_; my @sorted = sort { (stat $b)[9] <=> (stat $a)[9] } @paths; splice(@sorted, 0, $most) };
opendir(my $names, $folder) or exit;
my @sessions = $newest->(3, map { "$folder/$_" } grep { /\.jsonl$/ } readdir $names);
my @helpers;
for my $session (@sessions) {
  my $own = substr($session, 0, -6) . "/subagents";
  opendir(my $files, $own) or next;
  push @helpers, map { "$own/$_" } grep { /^agent-.*\.jsonl$/ } readdir $files;
}
my (%answered, @asked);
for my $path (@sessions, $newest->(50, @helpers)) {
  open(my $file, "<", $path) or next;
  my $size = -s $file;
  seek $file, $size > $tail ? $size - $tail : 0, 0;
  <$file> if $size > $tail;
  while (my $line = <$file>) {
    $answered{$_} = 1 for $line =~ /"tool_use_id":"([^"]+)"/g;
    next if index($line, '"type":"tool_use"') < 0;
    push @asked, length $line <= $longest ? $line : map { qq({"message":{"content":[{"type":"tool_use","id":"$_","name":"${tooLong}"}]}}) } $line =~ /"type":"tool_use","id":"([^"]+)"/g;
  }
}
for my $line (@asked) {
  my @ids = $line =~ /"type":"tool_use","id":"([^"]+)"/g;
  next if @ids && !grep { !$answered{$_} } @ids;
  chomp $line;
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

async function openInFiles(folder) {
  const output = await exec("perl", ["-e", openLines, folder]);
  const lines = output.stdout.split("\n").map(parsed).filter(Boolean);
  const answered = new Set(lines.filter((line) => typeof line === "string"));
  const blocks = lines.flatMap((line) => (Array.isArray(line.message?.content) ? line.message.content : []));
  return blocks.filter((block) => block.type === "tool_use" && !answered.has(block.id)).map(({ id, name, input }) => ({ id, name, input: input ?? {} }));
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

export function readOpenTools({ agent, folder }) {
  if (agent === "devin") return openInDevin(folder);
  if (agent === "droid") return openInFiles(droidProject(folder));
  return openInFiles(projectFolder(folder));
}
