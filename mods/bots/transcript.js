import { readTextFile, exec, home, terminals, watchFolder } from "herdr";
import { exists } from "fs/promises";
import { devinDatabase, devinFolder, readDevin } from "./devin.js";
import { agentOf, botsRoot } from "./team.js";

const projectsFolder = () => `${home()}/.claude/projects`;
const projectFolder = (folder) => `${projectsFolder()}/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;
const readMessages = 'grep -aE \'"type":"(user|assistant|queued_command)"\' "$1" | tail -n "$2"';
const pastedMarks = /^<\/?pasted_content id="[^"]*">\n?/gm;
const roomMarker = /^\[room (\S+) #\d+\]/;
const fileName = (path) => String(path ?? "").split("/").pop();
const quietTools = ["ToolSearch", "ListAgents", "TodoWrite", "TaskCreate", "TaskUpdate"];

const toolTitles = {
  Read: (input) => `Read ${fileName(input.file_path)}`,
  Edit: (input) => `Edited ${fileName(input.file_path)}`,
  MultiEdit: (input) => `Edited ${fileName(input.file_path)}`,
  Write: (input) => `Wrote ${fileName(input.file_path)}`,
  Bash: (input) => input.description ?? "Ran a command",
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
  return { ...entry, type: "user", origin, isMeta, message: { content: prompt } };
}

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
  const title = toolTitles[block.name]?.(input) ?? `Used ${block.name.split("__").pop().replaceAll("_", " ")}`;
  const request = input.command ?? input.message ?? JSON.stringify(input, null, 2);
  return {
    kind: "event",
    id: block.id,
    time: entry.timestamp,
    title,
    changes: changedLines(answer?.result),
    failed: answer?.failed ?? false,
    detail: [request, answer?.text].filter(Boolean).join("\n\n").slice(0, 3000),
  };
}

function assistantItems(entry, results) {
  return entry.message.content.flatMap((block, index) => {
    if (block.type === "text" && block.text.trim()) return [{ kind: "reply", id: `${entry.uuid}-${index}`, time: entry.timestamp, text: block.text }];
    if (block.type === "tool_use" && !quietTools.includes(block.name)) return [toolEvent(block, entry, results)];
    return [];
  });
}

function receivedEvent(entry, sender, detail) {
  return [{ kind: "event", id: entry.uuid, time: entry.timestamp, title: `Message from ${sender}`, changes: null, failed: false, detail }];
}

function userItems(entry) {
  const text = plainText(entry.message.content).replace(pastedMarks, "").trim();
  if (entry.origin?.kind === "peer") return receivedEvent(entry, entry.origin.name ?? "another bot", entry.origin.body ?? text);
  const terminalMessage = text.match(/^<hc from="([^"]*)"[^>]*>([\s\S]*?)(?:<\/hc>)?$/);
  if (terminalMessage) return receivedEvent(entry, terminalMessage[1], terminalMessage[2]);
  if (entry.isMeta || !text || /^<[a-z-]+>/.test(text)) return [];
  if (text.startsWith("[Request interrupted")) return [{ kind: "event", id: entry.uuid, time: entry.timestamp, title: "Interrupted by you", changes: null, failed: false, detail: "" }];
  return [{ kind: "mine", id: entry.uuid, time: entry.timestamp, text }];
}

function toolResults(entries) {
  const blocks = entries
    .filter((entry) => entry.type === "user" && Array.isArray(entry.message.content))
    .flatMap((entry) => entry.message.content.filter((block) => block.type === "tool_result").map((block) => ({ block, result: entry.toolUseResult })));
  return new Map(blocks.map(({ block, result }) => [block.tool_use_id, { result, failed: block.is_error === true, text: plainText(block.content) }]));
}

export function parseTranscript(text) {
  const entries = text.split("\n").map(parseLine).map(messageEntry).filter((entry) => entry?.message && !entry.isSidechain);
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

async function newestTranscript(bot) {
  const folder = projectFolder(bot.folder);
  if (!(await exists(folder))) return null;
  const listing = await exec("ls", ["-t", folder]);
  const newest = listing.stdout.split("\n").find((name) => name.endsWith(".jsonl"));
  return newest ? `${folder}/${newest}` : null;
}

export async function readTurns(bot, lines) {
  if ((await agentOf(bot.name)) === "devin") return readDevin(bot.folder, lines);
  const path = (await liveTranscript(bot)) ?? (await newestTranscript(bot));
  if (!path) return [];
  const output = await exec("sh", ["-c", readMessages, "sh", path, String(lines)]);
  return parseTranscript(output.stdout);
}

function roomEvent(turn) {
  const [message, ...items] = turn;
  const room = message.text.match(roomMarker)[1];
  const reply = items.findLast((item) => item.kind === "reply");
  return { kind: "event", id: message.id, time: message.time, title: `${reply ? "Answered in" : "Message from"} the room ${room}`, changes: null, failed: false, detail: reply?.text ?? message.text };
}

export async function readTranscript(bot, lines) {
  const turns = (await readTurns(bot, lines)).reduce((found, item) => {
    if (item.kind === "mine" || !found.length) return [...found, [item]];
    found.at(-1).push(item);
    return found;
  }, []);
  return turns.flatMap((turn) => (turn[0].kind === "mine" && roomMarker.test(turn[0].text) ? [roomEvent(turn)] : turn));
}

async function existingFolders() {
  const folders = [projectsFolder(), devinFolder()];
  const found = await Promise.all(folders.map(exists));
  return [botsRoot(), ...folders.filter((_folder, index) => found[index])];
}

export async function transcriptsChanged(folders) {
  const watched = [...folders.map(projectFolder), devinDatabase()];
  const relevant = (path) => watched.some((prefix) => path.startsWith(prefix)) || [projectsFolder(), devinFolder()].includes(path);
  for (;;) {
    const watches = (await existingFolders()).map((folder) => watchFolder(folder));
    const changed = await Promise.race(watches);
    watches.forEach((watch) => watch.cancel());
    if (!changed.some(relevant)) continue;
    await exec("sleep", ["0.2"]);
    return;
  }
}
