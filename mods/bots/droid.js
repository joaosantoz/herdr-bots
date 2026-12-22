import { exec, home } from "herdr";
import { exists } from "fs/promises";

export const droidFolder = () => `${home()}/.factory/sessions`;

export const droidProject = (folder) => `${droidFolder()}/${folder.replaceAll("/", "-")}`;

const mostSessions = 5;
const lineMarks = { added: "+", removed: "-" };

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function editResult(block) {
  const lines = parsed(block?.content)?.diffLines;
  if (!Array.isArray(lines)) return null;
  return { structuredPatch: [{ lines: lines.map((line) => `${lineMarks[line.type] ?? " "}${line.content}`) }] };
}

function readableBlock(block) {
  if (block.type !== "tool_result" || !block.model_content) return block;
  return { ...block, content: block.model_content };
}

function readableEntry(entry) {
  if (entry?.type !== "message" || entry.message.visibility === "llm_only") return null;
  const content = entry.message.content.filter((block) => !block.text?.startsWith("<system-reminder>"));
  return {
    type: entry.message.role,
    uuid: entry.id,
    timestamp: entry.timestamp,
    notice: entry.message.systemNotice === true,
    toolUseResult: editResult(content.find((block) => block.type === "tool_result")),
    message: { content: content.map((block) => (block.type === "tool_result" && typeof block.content === "string" ? { ...readableBlock(block), content: [{ type: "text", text: readableBlock(block).content }] } : block)) },
  };
}

const callsTools = (entry) => entry.message.content.some((block) => block.type === "tool_use");

export function droidEntries(lines) {
  let working = false;
  let last = null;
  return lines.map(parsed).map((line) => {
    if (line?.type === "agent_turn_outcome" && last?.notice) last.problem = line.reason !== "completed";
    if (line?.type === "agent_turn_outcome" || line?.type === "session_start") working = false;
    const entry = readableEntry(line);
    if (!entry) return null;
    last = { ...entry, queued: working };
    if (entry.type === "assistant") working = callsTools(entry);
    if (entry.type === "user" && !entry.notice && entry.message.content.length) working = true;
    return last;
  });
}

export async function droidSessions(folder) {
  const project = droidProject(folder);
  if (!(await exists(project))) return [];
  const listing = await exec("ls", ["-t", project]);
  return listing.stdout.split("\n").filter((name) => name.endsWith(".jsonl")).slice(0, mostSessions).map((name) => `${project}/${name}`);
}

export async function readDroidLines(folder, limit) {
  const sessions = (await droidSessions(folder)).reverse();
  if (!sessions.length) return [];
  const output = await exec("sh", ["-c", 'limit=$1; shift; grep -ah \'"type":"message"\' "$@" | tail -n "$limit"', "sh", String(limit), ...sessions]);
  return output.stdout.split("\n");
}
