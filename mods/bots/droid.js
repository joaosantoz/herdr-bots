import { exec, home } from "herdr";
import { exists } from "fs/promises";

export const droidFolder = () => `${home()}/.factory/sessions`;

export const droidProject = (folder) => `${droidFolder()}/${folder.replaceAll("/", "-")}`;

const mostSessions = 5;
const cleanEndings = ["completed", "spec_handoff"];
const interruptions = { cancelled: "Interrupted before the end", process_exit: "Droid closed before the end" };
const ownSessions = 'cd "$1" && ls -t | grep "[.]jsonl$" | while IFS= read -r name; do head -n 1 "$name" | grep -q \'"callingSessionId":"[^"]\' || printf "%s\\n" "$name"; done | head -n "$2"';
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

const callsTools = (entry) => entry.message.content.some((block) => block.type === "tool_use");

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

function brokenEnding({ reason, turnId }, last) {
  const text = interruptions[reason] ?? `Droid stopped: ${String(reason).replaceAll("_", " ")}`;
  return { type: "user", uuid: `${turnId}-end`, timestamp: last.timestamp, notice: true, problem: true, interrupted: reason === "cancelled", queued: false, message: { content: [{ type: "text", text }] } };
}

export function droidEntries(lines) {
  let working = false;
  let last = null;
  let written = null;
  return lines.map(parsed).map((line) => {
    if (line?.type === "agent_turn_outcome" || line?.type === "session_start") working = false;
    if (line?.type === "agent_turn_outcome" && written && cleanEndings.includes(line.reason)) written.message.stop_reason = "end_turn";
    const isBroken = line?.type === "agent_turn_outcome" && last && !cleanEndings.includes(line.reason);
    if (isBroken && last.notice) Object.assign(last, { problem: true, interrupted: line.reason === "cancelled" });
    if (isBroken && !last.notice) return brokenEnding(line, last);
    const entry = readableEntry(line);
    if (!entry) return null;
    last = { ...entry, queued: working };
    if (entry.type === "assistant") {
      written = last;
      working = callsTools(entry);
      last.message.stop_reason = working ? "tool_use" : "end_turn";
    }
    if (entry.type === "user" && !entry.notice && entry.message.content.length) working = true;
    return last;
  });
}

export async function droidSessions(folder, most = mostSessions) {
  const project = droidProject(folder);
  if (!(await exists(project))) return [];
  const listing = await exec("sh", ["-c", ownSessions, "sh", project, String(most)]);
  return listing.stdout.split("\n").filter(Boolean).map((name) => `${project}/${name}`);
}

export async function readDroidLines(folder, limit) {
  const sessions = (await droidSessions(folder)).reverse();
  if (!sessions.length) return [];
  const output = await exec("sh", ["-c", 'limit=$1; shift; grep -ahE \'"type":"(message|agent_turn_outcome)"\' "$@" | tail -n "$limit"', "sh", String(limit), ...sessions]);
  return output.stdout.split("\n");
}
