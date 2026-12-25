import { readTextFile, exec, home, terminals, watchFolder } from "herdr";
import { exists } from "fs/promises";
import { antigravityConversations, antigravityEntries, antigravitySessions, readAntigravityLines } from "./antigravity.js";
import { birthOf, isFrom, since } from "./birth.js";
import { compactionEvent } from "./conversations.js";
import { query, queryTogether } from "./database.js";
import { devinDatabase, devinFolder, readDevin, readDevinSessions } from "./devin.js";
import { droidEntries, droidFolder, droidProject, readDroidLines } from "./droid.js";
import { readKeeping } from "./kept-lines.js";
import { messageIdIn, openedText } from "./message-tag.js";
import { splitQuote } from "./quotes.js";
import { withoutSideTalks } from "./side-talks.js";
import { followSubagents } from "./subagents.js";
import { markedTitle, noticeMarker, readRuns, taskMarker } from "./tasks.js";
import { agentNames, botsRoot } from "./team.js";

const projectsFolder = () => `${home()}/.claude/projects`;
export const projectFolder = (folder) => `${projectsFolder()}/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
export const shortValues = String.raw`
my $character = qr/[^"\\\x80-\xff]|\\u[0-9a-fA-F]{4}|\\.|[\xc0-\xff][\x80-\xbf]*|[\x80-\xbf]/s;

sub closing_quote {
  my ($line, $from) = @_;
  while ((my $quote = index($$line, '"', $from)) >= 0) {
    my $before = $quote - 1;
    $before-- while substr($$line, $before, 1) eq "\\";
    return $quote if ($quote - 1 - $before) % 2 == 0;
    $from = $quote + 1;
  }
  return -1;
}

sub with_short_values {
  my $line = shift;
  my ($short, $from) = ("", 0);
  while ((my $open = index($line, '"', $from)) >= 0) {
    my $close = closing_quote(\$line, $open + 1);
    last if $close < 0;
    my $value = substr($line, $open + 1, $close - $open - 1);
    ($value) = substr($value, 0, $longest * 6) =~ /^((?:$character){0,$longest})/ if length $value > $longest;
    $short .= substr($line, $from, $open - $from) . "\"$value\"";
    $from = $close + 1;
  }
  return $short . substr($line, $from);
}
`;

const newestMessages = String.raw`
use strict;
my ($limit, @paths) = @ARGV;
my ($block, $message_space, $step_space, $longest) = (1_048_576, 4_000_000, 2_000_000, 3000);
${shortValues}
my @kept;

sub reads_on {
  my $line = shift;
  return 1 unless $line =~ /"type":"(?:user|assistant|queued_command)"/;
  $limit--;
  $line =~ s/"data":"[A-Za-z0-9+\/=]*"/"data":""/g;
  my $is_step = index($line, '"tool_use_id":') >= 0 || (index($line, '"type":"tool_use"') >= 0 && index($line, '"type":"text"') < 0);
  if ($is_step) {
    return 1 if $step_space < 0;
    $line = with_short_values($line) if length $line > $longest;
    return 1 if ($step_space -= length $line) < 0;
  } else {
    return 0 if ($message_space -= length $line) < 0 && @kept;
  }
  push @kept, $line;
  return 1;
}

my ($going, $between) = (1, "\f");
for my $path (@paths) {
  last unless $going && $limit > 0;
  push @kept, $between if @kept;
  open(my $file, "<", $path) or next;
  my ($position, $rest) = (-s $file, "");
  while ($going && $limit > 0 && $position > 0) {
    my $size = $position < $block ? $position : $block;
    $position -= $size;
    seek $file, $position, 0;
    read $file, my $text, $size;
    my @lines = split /\n/, $text . $rest, -1;
    $rest = $position > 0 ? shift @lines : "";
    while ($going && $limit > 0 && @lines) {
      $going = reads_on(pop @lines);
    }
  }
}
`;
const everyLine = `${newestMessages}
print map { "$_\\n" } reverse @kept;`;
const newLines = `
use Digest::MD5 qw(md5_base64);
my %known = map { $_ => 1 } split / /, shift @ARGV;
${newestMessages}
print map { my $digest = md5_base64($_); $_ eq $between ? "$_\\n" : $known{$digest} ? "$digest\\n" : "$digest$_\\n" } reverse @kept;`;
const mostConversations = 5;
const pastedMarks = /^<\/?pasted_content(?: id="[^"]*")?>\n?/gm;
const withoutMarks = (text) => text.replace(pastedMarks, "").trim();
const joinedMessage = /^([\s\S]*?\S)(?:\s*<pasted_content(?: id="[^"]*")?>\s*)?<hc from="([^"]*)"([^<>]*)>((?:(?!<hc from=")[\s\S])*)<\/hc>\s*(?:<\/pasted_content(?: id="[^"]*")?>\s*)?$/;
const picturesBeforeTag = /^(?:\[Image #\d+\]\s*)+(?=<hc from=")/;
const roomMarker = /^\[room (\S+) #\d+\]/;
const handoffMarker = /^\[handoff (.+) to (.+)\]/;
export const hiddenPrompts = [roomMarker, taskMarker, handoffMarker, noticeMarker].map((marker) => marker.source).join("|");
const agentMarks = ["task-notification", "system-reminder", "local-command-caveat", "local-command-stdout", "local-command-stderr", "command-name", "command-message", "command-args", "bash-input", "bash-stdout", "bash-stderr"];
export const agentMark = `^<(?:${agentMarks.join("|")})>`;
const startsWithAgentMark = new RegExp(agentMark);

function withoutPictures(text) {
  const message = text.replace(picturesBeforeTag, "");
  const isOnlyOneMessage = message.endsWith("</hc>") && message.lastIndexOf('<hc from="') === 0;
  return isOnlyOneMessage ? message : text;
}

export const isFromTerminal = (text) => /^<hc from="/.test(withoutPictures(withoutMarks(text)));
const fileName = (path) => String(path ?? "").split("/").pop();
const quietTools = ["ToolSearch", "ListAgents", "TodoWrite", "TaskCreate", "TaskUpdate"];

const toolTitles = {
  Read: (input) => `Read ${fileName(input.file_path)}`,
  Edit: (input) => `Edited ${fileName(input.file_path)}`,
  MultiEdit: (input) => `Edited ${fileName(input.file_path)}`,
  Write: (input) => `Wrote ${fileName(input.file_path)}`,
  Bash: (input) => input.description ?? "Ran a command",
  Create: (input) => `Wrote ${fileName(input.file_path)}`,
  ApplyPatch: () => "Edited files",
  Execute: (input) => input.summary ?? "Ran a command",
  LS: () => "Listed files",
  FetchUrl: (input) => `Opened ${input.url}`,
  Grep: () => "Searched in files",
  Glob: () => "Searched for files",
  WebSearch: (input) => `Searched the web for “${input.query}”`,
  WebFetch: (input) => `Opened ${input.url}`,
  Agent: (input) => `Delegated a task: ${input.description}`,
  Task: (input) => `Delegated a task: ${input.description}`,
  AskUserQuestion: (input) => `Asked: ${(input.questions ?? []).map((question) => question.question).join(" ")}`,
  Skill: (input) => `Used the ${input.skill} skill`,
  SendMessage: (input) => messageTitle(String(input.to ?? "")),
};

function messageTitle(recipient) {
  if (!recipient || recipient.includes(":")) return "Message to another bot";
  return `Message to ${recipient}`;
}

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function messageEntry(entry) {
  if (entry?.attachment?.type !== "queued_command") return entry;
  const { prompt, origin, isMeta } = entry.attachment;
  return { ...entry, type: "user", queued: true, origin, isMeta, message: { content: prompt } };
}

const entryOf = (line) => messageEntry(parseLine(line));

function plainText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
}

function changedLines(result) {
  if (!Array.isArray(result?.structuredPatch)) return null;
  const lines = result.structuredPatch.flatMap((part) => part.lines);
  const added = lines.filter((line) => line.startsWith("+")).length;
  const removed = lines.filter((line) => line.startsWith("-")).length;
  if (!added && !removed) return null;
  return { added, removed };
}

function toolEvent(block, entry, results) {
  const answer = results.get(block.id);
  const input = block.input ?? {};
  const title = block.title ?? toolTitles[block.name]?.(input) ?? `Used ${block.name.split("__").pop().replaceAll("_", " ")}`;
  const request = input.command ?? input.message ?? JSON.stringify(input, null, 2);
  return {
    kind: "event",
    id: block.id,
    time: entry.timestamp,
    title,
    changes: changedLines(answer?.result),
    failed: answer?.failed ?? false,
    detail: [request, answer?.text].filter(Boolean).join("\n\n").slice(0, 3000),
    ...(block.name === "SendMessage" && typeof input.message === "string" && { sent: { to: String(input.to ?? ""), text: input.message } }),
  };
}

function noticeEvent({ uuid, timestamp, problem = false, interrupted = false }, text) {
  return [{ kind: "event", id: uuid, time: timestamp, title: text.split("\n", 1)[0], changes: null, failed: problem, detail: text, aside: !problem, problem, ...(interrupted && { interrupted }) }];
}

const isUnfinished = ({ stop_reason: reason }) => reason === null || reason === "tool_use";

function assistantItems(entry, results) {
  if (entry.isApiErrorMessage) return noticeEvent({ ...entry, problem: true }, plainText(entry.message.content).trim());
  const mark = isUnfinished(entry.message) ? { unfinished: true } : {};
  return entry.message.content.flatMap((block, index) => {
    if (block.type === "text" && block.text.trim()) return [{ kind: "reply", id: `${entry.uuid}-${index}`, time: entry.timestamp, text: block.text, ...mark }];
    if (block.type === "tool_use" && !quietTools.includes(block.name)) return [{ ...toolEvent(block, entry, results), ...mark }];
    return [];
  });
}

function receivedEvent(entry, sender, detail, received = true, id = entry.uuid, message = null) {
  return [{ kind: "event", id, time: entry.timestamp, title: `Message from ${sender}`, changes: null, failed: false, detail, received, ...(received && { message: { from: sender, text: detail.trim(), ...(message && { id: message }) } }) }];
}

function taggedEvent(entry, [, sender, attributes, text], id) {
  const message = messageIdIn(attributes);
  return receivedEvent(entry, sender, message ? openedText(text) : text, true, id, message);
}

const mineEvent = (entry, text) => ({ kind: "mine", id: entry.uuid, time: entry.timestamp, ...splitQuote(text), queued: entry.queued === true });

function userItems(entry) {
  const written = plainText(entry.message.content);
  const text = withoutMarks(written);
  if (entry.notice) return noticeEvent(entry, text);
  if (entry.isCompactSummary) return [compactionEvent(entry.uuid, entry.timestamp)];
  if (entry.origin?.kind === "peer") return receivedEvent(entry, entry.origin.name ?? "another bot", entry.origin.body ?? text, !entry.origin.handback);
  const terminalMessage = withoutPictures(text).match(/^<hc from="([^"]*)"([^>]*)>([\s\S]*?)(?:<\/hc>)?$/);
  if (terminalMessage) return taggedEvent(entry, terminalMessage);
  if (entry.isMeta || !text || (entry.origin?.kind !== "human" && startsWithAgentMark.test(text))) return [];
  if (text.startsWith("[Request interrupted")) return [{ kind: "event", id: entry.uuid, time: entry.timestamp, title: "Interrupted by you", changes: null, failed: false, detail: "", interrupted: true }];
  const joined = written.match(joinedMessage);
  if (joined) return [mineEvent(entry, withoutMarks(joined[1])), ...taggedEvent(entry, joined.slice(1), `${entry.uuid}-received`)];
  return [mineEvent(entry, text)];
}

function toolResults(entries) {
  const blocks = entries
    .filter((entry) => entry.type === "user" && Array.isArray(entry.message.content))
    .flatMap((entry) => entry.message.content.filter((block) => block.type === "tool_result").map((block) => ({ block, result: entry.toolUseResult })));
  return new Map(blocks.map(({ block, result }) => [block.tool_use_id, { result, failed: block.is_error === true, text: plainText(block.content) }]));
}

const isFiller = (entry) => entry.message.model === "<synthetic>" && plainText(entry.message.content).trim() === "No response requested.";

export function parseEntries(found) {
  const entries = found.filter((entry) => entry?.message && !entry.isSidechain && !isFiller(entry));
  const results = toolResults(entries);
  return entries.flatMap((entry) => {
    if (entry.type === "assistant") return assistantItems(entry, results);
    return userItems(entry);
  });
}

async function liveTranscript(bot) {
  const processId = terminals().find((terminal) => terminal.address === bot.address)?.foreground?.pid;
  const sessionPath = `${home()}/.claude/sessions/${processId}.json`;
  if (!processId || !(await exists(sessionPath))) return null;
  const session = parseLine(await readTextFile(sessionPath));
  const path = `${projectFolder(bot.folder)}/${session?.sessionId}.jsonl`;
  return (await exists(path)) ? path : null;
}

async function savedTranscripts(bot) {
  const folder = projectFolder(bot.folder);
  if (!(await exists(folder))) return [];
  const listing = await exec("ls", ["-t", folder]);
  return withoutSideTalks(listing.stdout.split("\n").filter((name) => name.endsWith(".jsonl")).map((name) => `${folder}/${name}`));
}

export const claudeTranscript = async (bot) => (await liveTranscript(bot)) ?? (await savedTranscripts(bot))[0] ?? null;

export async function claudeTranscripts(bot, most = Infinity) {
  const [live, saved] = await Promise.all([liveTranscript(bot), savedTranscripts(bot)]);
  return [...new Set([live, ...saved].filter(Boolean))].slice(0, most);
}

async function readClaude(paths, lines) {
  if (!paths.length) return [];
  const output = await exec("perl", ["-e", everyLine, String(lines), ...paths]);
  return output.stdout.split("\f\n").map((conversation) => parsers.claude(conversation.split("\n")));
}

async function readClaudeKeeping(folder, paths, lines) {
  if (!paths.length) return [];
  const read = async (known) => (await exec("perl", ["-C0", "-e", newLines, known, String(lines), ...paths])).stdout;
  return (await readKeeping(`${lines} ${folder}`, read, entryOf)).map(parseEntries);
}

export const parsers = {
  claude: (lines) => parseEntries(lines.map(entryOf)),
  droid: (lines) => parseEntries(droidEntries(lines)),
  antigravity: (lines) => parseEntries(antigravityEntries(lines)),
};

const readAntigravity = async (bot, lines, most) => (await readAntigravityLines(await antigravitySessions(bot.folder, most), lines)).map(parsers.antigravity);

const readers = {
  antigravity: async (bot, lines) => (await readAntigravity(bot, lines, 1)).flat(),
  claude: async (bot, lines) => (await readClaude([await claudeTranscript(bot)].filter(Boolean), lines)).flat(),
  devin: (bot, lines) => readDevin(bot.folder, lines),
  droid: async (bot, lines) => parsers.droid(await readDroidLines(bot.folder, lines)),
};

const joinedReaders = {
  antigravity: (bot, lines) => readAntigravity(bot, lines, mostConversations),
  droid: async (bot, lines) => [await readers.droid(bot, lines)],
  claude: async (bot, lines) => readClaude(await claudeTranscripts(bot, mostConversations), lines),
  devin: (bot, lines) => readDevinSessions(bot.folder, lines, mostConversations),
};

export const readAgent = async (agent, bot, lines) => (await readers[agent]?.(bot, lines)) ?? [];

function inOrder(conversations) {
  const placed = conversations.flatMap((items, conversation) => {
    let latest = "";
    return items.map((item) => {
      latest = item.time > latest ? item.time : latest;
      return { item: { ...item, conversation }, place: latest };
    });
  });
  return placed.toSorted((first, second) => (first.place < second.place ? -1 : Number(first.place > second.place))).map(({ item }) => item);
}

export const joinConversations = (conversations) => [...new Map(inOrder(conversations).map((item) => [item.id, item])).values()];

const readConversations = async (agent, bot, lines) => joinConversations((await joinedReaders[agent]?.(bot, lines)) ?? []);

// Only for the screen and the calls to the user. Delivery, the end of a turn and permissions convert the file again.
export async function readConverted(agent, bot, lines) {
  if (agent !== "claude") return readConversations(agent, bot, lines);
  return joinConversations(await readClaudeKeeping(bot.folder, await claudeTranscripts(bot, mostConversations), lines));
}

export async function hasConversation(agent, bot) {
  const [{ opened }] = await query`select max(created_at) as opened from bot_conversations where bot = ${bot.name} and agent = ${agent} and state <> 'failed'`;
  const birth = await birthOf(bot.folder);
  const start = [opened ?? "", birth].toSorted().at(-1);
  return (await readAgent(agent, bot, 60)).some((item) => !start || isFrom(item.time, start));
}

async function readPeriods(name, birth, read) {
  const [{ agent, switches }] = await read`
    select coalesce((select agent from bots where name = ${name}), 'claude') as agent,
      (select json_group_array(json_object('id', id, 'previous', previous, 'agent', agent, 'time', created_at))
        from (select * from bot_switches where bot = ${name} order by id)) as switches`;
  const changes = JSON.parse(switches).filter(since(birth));
  return [...changes, { previous: agent, time: "9999" }].map((change, index, all) => ({ agent: change.previous, start: all[index - 1]?.time ?? "", end: change.time, change: all[index - 1] }));
}

export const agentsOf = async ({ name, folder }) => [...new Set((await readPeriods(name, await birthOf(folder), query)).map((period) => period.agent))];

const switchTitle = (previous, next) => (previous === next ? "Changed the model" : `Switched from ${previous} to ${next}`);

function handoffEvent(turn) {
  const [message] = turn;
  const [, previous, next] = message.text.match(handoffMarker);
  return { kind: "event", id: message.id, time: message.time, title: switchTitle(previous, next), changes: null, failed: false, detail: message.text, switched: true };
}

function newsEvent([message, ...items]) {
  const reply = items.findLast((item) => item.kind === "reply");
  return { kind: "event", id: message.id, time: message.time, title: "Received news of the cards it started", changes: null, failed: false, detail: reply?.text ?? message.text };
}

function foldedTurn(turn, runs) {
  if (turn[0].kind !== "mine") return cutTurn(turn, runs);
  if (noticeMarker.test(turn[0].text)) return [newsEvent(turn)];
  if (markedTitle(turn[0].text)) return [taskEvent(turn[0], turn, markedTitle(turn[0].text))];
  if (turn[0].kind === "mine" && roomMarker.test(turn[0].text)) return [roomEvent(turn)];
  if (turn[0].kind === "mine" && handoffMarker.test(turn[0].text)) return [handoffEvent(turn)];
  return turn;
}

function switchEvent({ id, previous, agent, time }) {
  return { kind: "event", id: `switch-${id}`, time, title: switchTitle(agentNames[previous] ?? previous, agentNames[agent] ?? agent), changes: null, failed: false, detail: "", switched: true };
}

function periodItems({ start, end, change }, items, runs) {
  const found = foldedTurns(items.filter((item) => item.time >= start && item.time < end), runs);
  if (!change || found.some((item) => item.switched)) return found;
  return [switchEvent(change), ...found];
}

function roomEvent(turn) {
  const [message, ...items] = turn;
  const room = message.text.match(roomMarker)[1];
  const reply = items.findLast((item) => item.kind === "reply");
  return { kind: "event", id: message.id, time: message.time, title: `${reply ? "Answered in" : "Message from"} the room ${room}`, changes: null, failed: false, detail: reply?.text ?? message.text };
}

function taskEvent({ id, time }, items, title) {
  const reply = items.findLast((item) => item.kind === "reply");
  return { kind: "event", id, time, title: `${reply ? "Worked on" : "Received"} the task ${title}`, changes: null, failed: false, detail: reply?.text ?? items[0].text ?? "", answer: reply };
}

function cutTurn(turn, runs) {
  const run = runs.find((candidate) => candidate.start <= turn[0].time && turn[0].time < candidate.end);
  if (!run) return turn;
  return [taskEvent({ id: `task-run-${run.id}`, time: turn[0].time }, turn, run.title)];
}

function foldedTurns(items, runs) {
  const turns = items.reduce((found, item) => {
    const isAsked = item.kind === "mine" || (item.received && found.at(-1)?.at(-1).kind === "reply");
    if (isAsked || item.conversation !== found.at(-1)?.at(-1).conversation || !found.length) return [...found, [item]];
    found.at(-1).push(item);
    return found;
  }, []);
  return turns.flatMap((turn) => foldedTurn(turn, runs));
}

export async function foldedItems(name, items) {
  const isCut = items.length > 0 && items[0].kind !== "mine";
  return foldedTurns(items, isCut ? await readRuns(name) : []);
}

const openEnd = "9999";

export async function readTranscript(bot, lines, read = readConversations) {
  const birth = await birthOf(bot.folder);
  const together = queryTogether();
  const [periods, runs] = await Promise.all([readPeriods(bot.name, birth, together), readRuns(bot.name, together)]);
  const agents = [...new Set(periods.map((period) => period.agent))];
  const items = Object.fromEntries(await Promise.all(agents.map(async (agent) => [agent, (await read(agent, bot, lines)).filter(since(birth))])));
  const isCut = Object.values(items).some((found) => found.length && found[0].kind !== "mine");
  const cards = isCut && runs.some((run) => run.end === openEnd) ? await readRuns(bot.name) : runs;
  return periods.flatMap((period) => periodItems(period, items[period.agent], isCut ? cards : []));
}

async function existingFolders() {
  const folders = [projectsFolder(), devinFolder(), droidFolder(), antigravityConversations()];
  const found = await Promise.all(folders.map(exists));
  return [botsRoot(), ...folders.filter((_folder, index) => found[index])];
}

export async function nextChange(folders) {
  const watched = [...folders.map(projectFolder), ...folders.map(droidProject), devinDatabase(), `${antigravityConversations()}/`];
  const relevant = (path) => watched.some((prefix) => path.startsWith(prefix)) || [projectsFolder(), devinFolder(), droidFolder(), antigravityConversations()].includes(path);
  for (;;) {
    const watches = (await existingFolders()).map((folder) => watchFolder(folder));
    const changed = await Promise.race(watches).finally(() => watches.forEach((watch) => watch.cancel()));
    if (!changed.some(relevant)) continue;
    await exec("sleep", ["0.2"]);
    return;
  }
}

export const transcriptsChanged = (folders, watched) => Promise.all([watched, folders.includes(botsRoot()) && followSubagents()]);
