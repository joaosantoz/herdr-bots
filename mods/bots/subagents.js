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
const held = new Map();
const readings = new Map();
const mostReadings = 40;
const mostKnown = 300000;

const linesOfSubagents = String.raw`
use strict;
use POSIX qw(strftime);
my ($since, @sources) = @ARGV;

sub newest_time {
  my ($newest) = sort { $b cmp $a } $_[0] =~ /"timestamp":"(\d{4}-[\d:.TZ-]+)"/g;
  return $newest // "";
}

sub edge_at {
  my ($file, $position) = @_;
  my $size = $position < 200 ? $position : 200;
  seek $file, $position - $size, 0;
  read $file, my $text, $size;
  return unpack("H*", $text // "");
}

while (my ($path, $known) = splice(@sources, 0, 2)) {
  open(my $file, "<", $path) or next;
  my ($device, $inode, $written) = (stat $file)[0, 1, 9];
  next if strftime("%Y-%m-%dT%H:%M:%S.999Z", gmtime($written)) lt $since;
  my $identity = "$device:$inode";
  my ($same, $position, $edge, $stopped, @lists) = split /\t/, $known, -1;
  my $continues = $known ne "" && $same eq $identity && edge_at($file, $position) eq $edge;
  ($position, $stopped, @lists) = (0, "", "", "", "") unless $continues;
  my %calls = map { $_ => 1 } split /\x1f/, $lists[0];
  my %agents = map { $_ => 1 } split /\x1f/, $lists[1];
  my %outputs = split /\x1f/, $lists[2];
  my $last;
  print $continues ? "more" : "whole", "\t$path\n";
  seek $file, $position, 0;
  while (my $line = <$file>) {
    last unless $line =~ /\n\z/;
    $position += length $line;
    $last = $line if index($line, '"timestamp":"') >= 0 && $line =~ /"type":"(?:user|assistant)"/;
    my $starts = index($line, '"name":"Agent"') >= 0 && $line =~ /"type":"assistant"/;
    my $ends = index($line, '<task-notification>') >= 0 && $line =~ /"type":"(?:user|queued_command)"/;
    my ($answered) = %calls ? $line =~ /"tool_use_id":"([^"]+)"/ : ();
    my $commands = $line =~ /"(?:backgroundTaskId|taskId)":"/ && $line =~ /"type":"user"/;
    my $stops = index($line, '"task_id":"') >= 0 && index($line, '"Successfully stopped task: ') >= 0 && $line =~ /"type":"user"/;
    next unless $starts || $ends || $commands || $stops || ($answered && $calls{$answered});
    next if newest_time($line) lt $since;
    if ($starts) {
      $calls{$_} = 1 for $line =~ /"id":"([^"]+)"/g;
    }
    if (index($line, '"isAsync":true') >= 0) {
      $agents{$_} = 1 for $line =~ /"agentId":"([\w-]+)"/g;
    }
    if ($commands) {
      my ($task) = $line =~ /"backgroundTaskId":"([\w-]+)"/;
      my ($output) = $line =~ /"backgroundOutputPath":"([^"\\]+)"/;
      $outputs{$task} = $output if $task && $output;
    }
    chomp $line;
    print "$line\n";
  }
  $stopped = newest_time($last) if defined $last;
  my @found = (join("\x1f", sort keys %calls), join("\x1f", sort keys %agents), join("\x1f", %outputs));
  print join("\t", "known", $identity, $position, edge_at($file, $position), $stopped, @found), "\n";
  print qq({"type":"last","timestamp":"$stopped"}\n) if $stopped;
  for my $task (sort keys %outputs) {
    my $changed = (stat $outputs{$task})[9] or next;
    my $time = strftime("%Y-%m-%dT%H:%M:%SZ", gmtime($changed));
    print qq({"type":"sign","agentId":"$task","timestamp":"$time"}\n);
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

function stopIn({ type, toolUseResult: result, timestamp }) {
  const isStop = type === "user" && Boolean(result?.task_id) && String(result.message).startsWith("Successfully stopped task: ");
  return isStop ? [[result.task_id, { state: endings.stopped, time: timestamp }]] : [];
}

function endOf(entry) {
  const [, agent, status] = notificationIn(entry).match(ending) ?? [];
  if (!agent) return stopIn(entry);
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

function monitorIn(start, end, { timeoutMs, persistent }) {
  if (end) return { ...start, state: end.state, ended_at: end.time, closes: Date.parse(end.time) };
  return { ...start, state: "running", closes: Date.parse(start.started_at) + (persistent ? longestSilence : timeoutMs) };
}

function commandIn({ toolUseResult: result, timestamp }, ends, signs) {
  const id = result.backgroundTaskId ?? result.taskId;
  const start = { id, kind: "command", title: null, started_at: timestamp, ended_at: null };
  if (result.backgroundTaskId) return inBackground(start, ends.get(id), signs.get(id));
  return monitorIn(start, ends.get(id), result);
}

const startsCommand = ({ type, toolUseResult: result }) => type === "user" && Boolean(result?.backgroundTaskId || (result?.taskId && Number.isFinite(result.timeoutMs)));

function callsIn(entry) {
  if (entry.type !== "assistant") return [];
  return blocksOf(entry, "tool_use").filter((block) => block.name === "Agent").map((block) => ({ id: block.id, title: titleOf(block.input?.description), started_at: entry.timestamp }));
}

function answersIn(entry) {
  if (entry.type !== "user") return [];
  const { isAsync, agentId, status } = entry.toolUseResult ?? {};
  return blocksOf(entry, "tool_result").map((block) => [block.tool_use_id, { failed: block.is_error === true, isAsync, agentId, status, time: entry.timestamp }]);
}

function commandStartIn({ toolUseResult: result, timestamp, ...entry }) {
  if (!startsCommand({ ...entry, toolUseResult: result })) return [];
  const { backgroundTaskId, taskId, timeoutMs, persistent } = result;
  return [{ toolUseResult: { backgroundTaskId, taskId, timeoutMs, persistent }, timestamp }];
}

const factsOf = (entry) => ({ calls: callsIn(entry), answers: answersIn(entry), ends: endOf(entry), commands: commandStartIn(entry) });

const factsIn = (lines) => lines.map(parsed).filter((entry) => entry && !entry.isSidechain).map(factsOf);

function worksIn(facts, signs) {
  const answers = new Map(facts.flatMap((fact) => fact.answers));
  const ends = new Map(facts.flatMap((fact) => fact.ends));
  const commands = facts.flatMap((fact) => fact.commands).map((command) => commandIn(command, ends, signs));
  const subagents = facts.flatMap((fact) => fact.calls).map((call) => {
    const start = { ...call, ended_at: null, closes: 0 };
    const answer = answers.get(call.id);
    if (!answer) return { ...start, state: "running" };
    if (answer.isAsync) return inBackground(start, ends.get(answer.agentId), signs.get(answer.agentId));
    return { ...start, state: answer.failed ? "failed" : endings[answer.status] ?? "unknown", ended_at: answer.time };
  });
  return [...subagents, ...commands];
}

async function conversationsOf(bot) {
  const folder = projectFolder(bot.folder);
  if (!(await exists(folder))) return [];
  return (await readdir(folder)).filter((name) => name.endsWith(".jsonl")).map((name) => `${folder}/${name}`);
}

function remember(key, reading) {
  readings.delete(key);
  readings.set(key, reading);
  if (readings.size > mostReadings) readings.delete(readings.keys().next().value);
}

const isSign = (line) => line.startsWith('{"type":"sign"') || line.startsWith('{"type":"last"');
const hasFacts = (fact) => Object.values(fact).some((found) => found.length);

function readingOf([heading, ...lines], since, before) {
  const [start, path] = heading.split("\t");
  const known = lines.find((line) => line.startsWith("known\t"))?.slice("known\t".length);
  const earlier = start === "more" ? before.get(path).facts : [];
  const facts = [...earlier, ...factsIn(lines.filter((line) => !isSign(line))).filter(hasFacts)];
  if (known) remember(`${since}\n${path}`, { known, facts });
  return { facts, signs: lines.filter(isSign).map(parsed) };
}

function readingsBefore(paths, since) {
  const before = new Map(paths.map((path) => [path, readings.get(`${since}\n${path}`)]));
  const size = [...before.values()].reduce((total, reading) => total + (reading?.known.length ?? 0), 0);
  return size > mostKnown ? new Map() : before;
}

function sectionsOf(lines) {
  return lines.reduce((sections, line) => {
    if (/^(?:more|whole)\t/.test(line)) return [...sections, [line]];
    sections.at(-1)?.push(line);
    return sections;
  }, []);
}

async function readWork(paths, since) {
  if (!paths.length) return { works: [], stopped: 0 };
  const before = readingsBefore(paths, since);
  const output = await exec("perl", ["-e", linesOfSubagents, since, ...paths.flatMap((path) => [path, before.get(path)?.known ?? ""])]);
  const found = sectionsOf(output.stdout.split("\n")).map((lines) => readingOf(lines, since, before));
  const signs = found.flatMap((reading) => reading.signs);
  const times = new Map(signs.filter((sign) => sign.type === "sign").map((sign) => [sign.agentId, sign.timestamp]));
  const lasts = signs.filter((sign) => sign.type === "last").map((sign) => Date.parse(sign.timestamp));
  return { works: worksIn(found.flatMap((reading) => reading.facts), times).filter((work) => work.started_at >= since), stopped: Math.max(0, ...lasts) };
}

const readSubagentsIn = async (paths, since) => (await readWork(paths, since)).works;

const isCommand = (subagent) => subagent.kind === "command";
const isSubagent = (subagent) => !isCommand(subagent);

function shownFor(bot, isWorking) {
  return ({ id, title, state, started_at, ended_at, closes }) => {
    const isAlive = closes ? bot.status !== "offline" : isWorking;
    return { id, title, state: state === "running" && !isAlive ? "unknown" : state, started_at, ended_at };
  };
}

function share(subagents) {
  if (JSON.stringify(subagents) !== JSON.stringify(shared("bots.subagents") ?? {})) setShared("bots.subagents", subagents);
}

function shareCommands(commands) {
  if (JSON.stringify(commands) !== JSON.stringify(shared("bots.commands") ?? {})) setShared("bots.commands", commands);
}

export async function readRunSubagents(run, agent, bot) {
  const subagents = agent === "claude" ? await readSubagentsIn([await claudeTranscript(bot)].filter(Boolean), run.sent_at) : [];
  found.set(run.id, subagents);
  held.delete(run.id);
  share({ ...shared("bots.subagents"), [run.bot]: subagents.filter(isSubagent).map(shownFor(bot, isBusy(bot))) });
  shareCommands({ ...shared("bots.commands"), [run.bot]: subagents.filter((command) => isCommand(command) && command.state === "running").length });
  return subagents;
}

export const isOpenAt = (subagent, time) => Date.parse(subagent.started_at) <= time && time < subagent.closes;

export const holdRun = (run, until) => held.set(run.id, until);

export const hasOpenSubagents = (run) => Date.now() < (held.get(run.id) ?? 0) || (found.get(run.id) ?? []).some((subagent) => isSubagent(subagent) && isOpenAt(subagent, Date.now()));

export async function runsInBackground(bot, opened) {
  if (bot.agent !== "claude") return false;
  const now = Date.now();
  const { works, stopped } = await readWork(await conversationsOf(bot), new Date(opened).toISOString());
  const protectsCommands = now < stopped + longestSilence;
  return works.some((work) => (isSubagent(work) ? isOpenAt(work, now) : protectsCommands && (!work.ended_at || isOpenAt(work, now))));
}

export async function followSubagents() {
  const runs = (await readOpenRuns()).filter((run) => run.state !== "waiting");
  await Promise.all(runs.map(async (run) => readRunSubagents(run, run.switched_from ?? (await agentOf(run.bot)), readBot(run.bot))));
  [...found.keys()].filter((id) => !runs.some((run) => run.id === id)).forEach((id) => {
    found.delete(id);
    held.delete(id);
  });
  const ofRuns = (values) => Object.fromEntries(Object.entries(values ?? {}).filter(([name]) => runs.some((run) => run.bot === name)));
  share(ofRuns(shared("bots.subagents")));
  shareCommands(ofRuns(shared("bots.commands")));
}

export function runningCommandsOf(botName) {
  if (readBot(botName).status === "offline") return 0;
  return shared("bots.commands")?.[botName] ?? 0;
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
  const subagents = await readSubagentsIn(await conversationsOf(bot), run.sent_at);
  return subagents.filter((subagent) => isSubagent(subagent) && subagent.started_at < (run.ended_at ?? "9999")).map(shownFor(bot, isBusy(bot) && !run.ended_at));
}
