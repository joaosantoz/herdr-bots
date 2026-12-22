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

export function droidEntry(line) {
  const entry = parsed(line);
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

export async function readDroidLines(folder, limit) {
  const project = droidProject(folder);
  if (!(await exists(project))) return [];
  const listing = await exec("ls", ["-t", project]);
  const sessions = listing.stdout.split("\n").filter((name) => name.endsWith(".jsonl")).slice(0, mostSessions).reverse();
  if (!sessions.length) return [];
  const output = await exec("sh", ["-c", 'limit=$1; shift; grep -ah \'"type":"message"\' "$@" | tail -n "$limit"', "sh", String(limit), ...sessions.map((name) => `${project}/${name}`)]);
  return output.stdout.split("\n");
}
