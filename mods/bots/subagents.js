import { exec, setShared, shared } from "herdr";
import { exists, readdir } from "fs/promises";
import { query } from "./database.js";
import { beginningOf, cleaned } from "./requests.js";
import { readOpenRuns } from "./tasks.js";
import { agentOf, isBusy, readBot } from "./team.js";
import { claudeTranscript, projectFolder } from "./transcript.js";

const longestSilence = 1800000;
const lateWrite = 5000;
const longestTitle = 120;
const endings = { completed: "done", failed: "failed", killed: "failed", stopped: "failed", cancelled: "failed" };
const ending = /^<task-notification>\n<task-id>([^<]+)<\/task-id>(?:\n<[a-z-]+>[^<]*<\/[a-z-]+>)*?\n<status>(\w+)<\/status>/;
const found = new Map();

const linesOfSubagents = String.raw`
use strict;
use POSIX qw(strftime);
my ($since, @paths) = @ARGV;

sub newest_time {
  my ($newest) = sort { $b cmp $a } $_[0] =~ /"timestamp":"(\d{4}-[\d:.TZ-]+)"/g;
  return $newest // "";
}

for my $path (@paths) {
  open(my $file, "<", $path) or next;
  my (%calls, %agents);
  while (my $line = <$file>) {
    my $starts = index($line, '"name":"Agent"') >= 0 && $line =~ /"type":"assistant"/;
    my $ends = index($line, '<task-notification>') >= 0 && $line =~ /"type":"(?:user|queued_command)"/;
    my ($answered) = %calls ? $line =~ /"tool_use_id":"([^"]+)"/ : ();
    next unless $starts || $ends || ($answered && $calls{$answered});
    next if newest_time($line) lt $since;
    if ($starts) {
      $calls{$_} = 1 for $line =~ /"id":"([^"]+)"/g;
    }
    if (index($line, '"isAsync":true') >= 0) {
      $agents{$_} = 1 for $line =~ /"agentId":"([\w-]+)"/g;
    }
    chomp $line;
    print "$line\n";
  }
  my ($folder) = $path =~ /^(.*)\.jsonl$/s;
  for my $agent (sort keys %agents) {
    open(my $own, "<", "$folder/subagents/agent-$agent.jsonl") or next;
    my ($size, $changed) = (stat $own)[7, 9];
    seek $own, $size > 200_000 ? $size - 200_000 : 0, 0;
    read $own, my $text, 200_000;
    my $changed_time = strftime("%Y-%m-%dT%H:%M:%SZ", gmtime($changed + 1));
    my $written = newest_time($text) || $changed_time;
    my $time = $written lt $changed_time ? $written : $changed_time;
    print qq({"type":"sign","agentId":"$agent","timestamp":"$time"}\n);
  }
}`;

function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

const blocksOf = (entry, type) => (Array.isArray(entry.message?.content) ? entry.message.content.filter((block) => block.type === type) : []);

function notificationIn(entry) {
  if (entry.origin?.kind === "task-notification") return String(entry.message?.content);
  if (entry.attachment?.commandMode === "task-notification") return String(entry.attachment.prompt);
  return "";
}

function endOf(entry) {
  const [, agent, status] = notificationIn(entry).match(ending) ?? [];
  if (!agent) return [];
  return [[agent, { state: endings[status] ?? "unknown", time: entry.timestamp }]];
}

function titleOf(description) {
  if (typeof description !== "string") return null;
  return beginningOf(cleaned(description).replace(/\s+/g, " "), longestTitle) || null;
}

function inBackground(start, end, sign) {
  const active = Math.max(Date.parse(start.started_at), Date.parse(sign ?? start.started_at));
  if (end && active <= Date.parse(end.time) + lateWrite) return { ...start, state: end.state, ended_at: end.time, closes: Date.parse(end.time) };
  const closes = active + longestSilence;
  return { ...start, state: Date.now() < closes ? "running" : "unknown", closes };
}

function subagentsIn(lines) {
  const entries = lines.map(parsed).filter((entry) => entry && !entry.isSidechain);
  const calls = entries.filter((entry) => entry.type === "assistant").flatMap((entry) => blocksOf(entry, "tool_use").filter((block) => block.name === "Agent").map((block) => ({ id: block.id, title: titleOf(block.input?.description), started_at: entry.timestamp })));
  const answers = new Map(entries.filter((entry) => entry.type === "user").flatMap((entry) => blocksOf(entry, "tool_result").map((block) => [block.tool_use_id, { failed: block.is_error === true, result: entry.toolUseResult, time: entry.timestamp }])));
  const ends = new Map(entries.flatMap(endOf));
  const signs = new Map(entries.filter((entry) => entry.type === "sign").map((entry) => [entry.agentId, entry.timestamp]));
  return calls.map((call) => {
    const start = { ...call, ended_at: null, closes: 0 };
    const answer = answers.get(call.id);
    if (!answer) return { ...start, state: "running" };
    if (answer.result?.isAsync) return inBackground(start, ends.get(answer.result.agentId), signs.get(answer.result.agentId));
    return { ...start, state: answer.failed ? "failed" : endings[answer.result?.status] ?? "unknown", ended_at: answer.time };
  });
}

async function readSubagentsIn(paths, since) {
  if (!paths.length) return [];
  const output = await exec("perl", ["-e", linesOfSubagents, since, ...paths]);
  return subagentsIn(output.stdout.split("\n")).filter((subagent) => subagent.started_at >= since);
}

function shownFor(bot, isWorking) {
  return ({ id, title, state, started_at, ended_at, closes }) => {
    const isAlive = closes ? bot.status !== "offline" : isWorking;
    return { id, title, state: state === "running" && !isAlive ? "unknown" : state, started_at, ended_at };
  };
}

function share(subagents) {
  if (JSON.stringify(subagents) !== JSON.stringify(shared("bots.subagents") ?? {})) setShared("bots.subagents", subagents);
}

export async function readRunSubagents(run, agent, bot) {
  const subagents = agent === "claude" ? await readSubagentsIn([await claudeTranscript(bot)].filter(Boolean), run.sent_at) : [];
  found.set(run.id, subagents);
  share({ ...shared("bots.subagents"), [run.bot]: subagents.map(shownFor(bot, isBusy(bot))) });
  return subagents;
}

export const isOpenAt = (subagent, time) => Date.parse(subagent.started_at) <= time && time < subagent.closes;

export const hasOpenSubagents = (run) => (found.get(run.id) ?? []).some((subagent) => isOpenAt(subagent, Date.now()));

export async function followSubagents() {
  const runs = (await readOpenRuns()).filter((run) => run.state !== "waiting");
  await Promise.all(runs.map(async (run) => readRunSubagents(run, run.switched_from ?? (await agentOf(run.bot)), readBot(run.bot))));
  [...found.keys()].filter((id) => !runs.some((run) => run.id === id)).forEach((id) => found.delete(id));
  share(Object.fromEntries(Object.entries(shared("bots.subagents") ?? {}).filter(([name]) => runs.some((run) => run.bot === name))));
}

export function subagentsOf(botName) {
  if (readBot(botName).status === "offline") return [];
  return shared("bots.subagents")?.[botName] ?? [];
}

export async function readSubagents(taskId) {
  const [run] = await query`
    select bot, sent_at, ended_at, coalesce(
      (select previous from bot_switches where bot_switches.bot = task_runs.bot and bot_switches.created_at >= task_runs.sent_at order by bot_switches.id limit 1),
      (select agent from bots where name = task_runs.bot), 'claude') as agent
    from task_runs where task = ${String(taskId)} and sent_at is not null order by id desc limit 1`;
  if (run?.agent !== "claude") return [];
  const bot = readBot(run.bot);
  const folder = projectFolder(bot.folder);
  if (!(await exists(folder))) return [];
  const paths = (await readdir(folder)).filter((name) => name.endsWith(".jsonl")).map((name) => `${folder}/${name}`);
  const subagents = await readSubagentsIn(paths, run.sent_at);
  return subagents.filter((subagent) => subagent.started_at < (run.ended_at ?? "9999")).map(shownFor(bot, isBusy(bot) && !run.ended_at));
}
