import { exec } from "herdr";
import { antigravityKinds, antigravitySessions } from "./antigravity.js";
import { readDevinSince } from "./devin.js";
import { droidSessions } from "./droid.js";
import { isOpenAt } from "./subagents.js";
import { hasEnding } from "./task-result.js";
import { claudeTranscript, claudeTranscripts, hiddenPrompts, isFromTerminal, parsers } from "./transcript.js";

const sentByMod = new RegExp(hiddenPrompts);

const linesSince = String.raw`
use strict;
my ($since, @paths) = @ARGV;
my ($block, $space) = (1_048_576, 4_000_000);
my @kept;

sub reads_on {
  my $line = shift;
  return 1 unless $line =~ /"type":"(?:user|assistant|queued_command|message|session_start|agent_turn_outcome|${antigravityKinds})"/;
  my $written = $line =~ /"type":"assistant"|"role":"assistant"|"type":"PLANNER_RESPONSE"/;
  return 1 if !$written && index($line, '"tool_use_id":') >= 0;
  if ($written) {
    my ($time) = sort { $b cmp $a } $line =~ /"(?:timestamp|created_at)":"(\d{4}-[^"]*)"/g;
    return 0 if $time && $time lt $since;
  }
  if ($written && index($line, '"type":"text"') < 0 && index($line, '"type":"PLANNER_RESPONSE"') < 0) {
    return 1 if $space < 0;
    $space -= length $line;
  }
  $line =~ s/"data":"[^"]*"/"data":""/g;
  push @kept, $line;
  return 1;
}

for my $path (@paths) {
  open(my $file, "<", $path) or next;
  my ($position, $rest, $going) = (-s $file, "", 1);
  while ($going && $position > 0) {
    my $size = $position < $block ? $position : $block;
    $position -= $size;
    seek $file, $position, 0;
    read $file, my $text, $size;
    my @lines = split /\n/, $text . $rest, -1;
    $rest = $position > 0 ? shift @lines : "";
    while ($going && @lines) {
      $going = reads_on(pop @lines);
    }
  }
}
print map { "$_\n" } reverse @kept;`;

async function readLines(paths, since) {
  if (!paths.length) return [];
  const output = await exec("perl", ["-e", linesSince, since.toISOString(), ...paths]);
  return output.stdout.split("\n");
}

const readers = {
  claude: async (bot, since) => parsers.claude(await readLines([await claudeTranscript(bot)].filter(Boolean), since)),
  devin: (bot, since) => readDevinSince(bot.folder, since),
  antigravity: async (bot, since) => parsers.antigravity(await readLines(await antigravitySessions(bot.folder, 1), since)),
  droid: async (bot, since) => parsers.droid(await readLines(await droidSessions(bot.folder), since)),
};

function startsAnotherTurn(item, previous, subagents) {
  const isFromMod = item.kind === "mine" && sentByMod.test(item.text);
  const ended = previous?.kind === "reply" && hasEnding(previous.text);
  if (!isFromMod && subagents.some((subagent) => isOpenAt(subagent, Date.parse(item.time)) && !(ended && subagent.kind === "command"))) return false;
  if (item.received) return previous?.kind === "reply";
  if (item.kind !== "mine") return false;
  return !item.queued || isFromMod;
}

export async function userWroteSince(agent, bot, since) {
  const items = (await readers[agent]?.(bot, since)) ?? [];
  return items.some((item) => item.kind === "mine" && Date.parse(item.time) >= since.getTime() && !sentByMod.test(item.text) && !isFromTerminal(item.text));
}

function withoutQueue(line) {
  if (!line.includes('"type":"queue-operation"')) return line;
  try {
    const { operation, timestamp, content } = JSON.parse(line);
    return operation === "enqueue" ? JSON.stringify({ type: "user", timestamp, message: { content } }) : "";
  } catch {
    return "";
  }
}

async function linesWith(text, paths) {
  if (!paths.length) return [];
  const { code, stdout, stderr } = await exec("grep", ["-hF", "-e", text, "--", ...paths]);
  if (code > 1 && !stdout) throw new Error(stderr.trim());
  return stdout.split("\n").filter(Boolean).map(withoutQueue);
}

export async function messageArrived(agent, bot, { id, sent_at }) {
  const since = new Date(Math.floor(Date.parse(sent_at) / 1000) * 1000);
  const items = agent === "claude" ? parsers.claude(await linesWith(`message=\\"${id}\\"`, await claudeTranscripts(bot))) : ((await readers[agent]?.(bot, since)) ?? []);
  return items.some((item) => item.message?.id === String(id) && Date.parse(item.time) >= since.getTime());
}

export async function readTurn(agent, bot, sentAt, isPrompt, subagents = []) {
  const since = new Date(Math.floor(Date.parse(sentAt) / 1000) * 1000);
  const items = (await readers[agent]?.(bot, since)) ?? [];
  const start = items.findLastIndex((item) => item.kind === "mine" && isPrompt(item.text) && Date.parse(item.time) >= since.getTime());
  if (start < 0) return null;
  const following = items.slice(start + 1).filter((item) => !item.aside);
  const end = following.findIndex((item, index) => startsAnotherTurn(item, following[index - 1], subagents));
  const own = end < 0 ? following : following.slice(0, end);
  const last = own.at(-1);
  const limit = end < 0 ? Infinity : Date.parse(following[end].time);
  const started = subagents.filter((subagent) => Date.parse(subagent.started_at) < limit);
  return { prompt: items[start], items: own, current: end < 0, subagents: started, problem: last?.problem ? last.title : null };
}
