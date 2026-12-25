import { exec, home, readTextFile } from "herdr";
import { beginningOf, cleaned } from "./requests.js";
import { agentNames } from "./team.js";

const longestDescription = 200;
const validName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const invisibleCharacters = /\p{Cf}/gu;
const headerLine = /^(?:[\w-]+:(?:\s|$)|[\s#-]|$)/;
const continuedLine = /^[\s-]/;

const folders = {
  claude: { personal: [".claude/skills"], own: [".claude/skills"] },
  antigravity: { personal: [".gemini/config/skills", ".agents/skills"], own: [".agents/skills"] },
  droid: { personal: [".factory/skills", ".agents/skills"], own: [".factory/skills"] },
  devin: { personal: [".config/devin/skills", ".agents/skills"], own: [".devin/skills", ".agents/skills"] },
};

function readHeader(text) {
  const header = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1];
  const lines = header?.split("\n");
  return lines?.every((line) => headerLine.test(line)) ? lines : null;
}

function readField(lines, field) {
  const start = lines.findIndex((line) => line.startsWith(`${field}:`));
  if (start < 0) return "";
  const following = lines.slice(start + 1);
  const end = following.findIndex((line) => line && !continuedLine.test(line));
  const first = lines[start].slice(field.length + 1).trim().replace(/^[|>][+-]?\d?$/, "");
  return [first, ...(end < 0 ? following : following.slice(0, end)).map((line) => line.trim())].filter(Boolean).join(" ");
}

function plainText(value) {
  const quote = value.match(/^["']/)?.[0];
  if (quote) return value.length > 1 && value.endsWith(quote) ? value.slice(1, -1) : "";
  return /^[[{&*!%@`]/.test(value) ? "" : value;
}

function isForUserOnly(lines, agent) {
  if (/^["']?true\b/i.test(readField(lines, "disable-model-invocation"))) return true;
  const triggers = readField(lines, "triggers");
  return agent === "devin" && Boolean(triggers) && !/\bmodel\b/.test(triggers);
}

export function parseSkill(folder, text, agent) {
  const lines = readHeader(text);
  if (!lines || !validName.test(folder) || plainText(readField(lines, "name")) !== folder || isForUserOnly(lines, agent)) return null;
  const description = cleaned(plainText(readField(lines, "description")).replace(invisibleCharacters, "")).toWellFormed();
  return description ? { name: folder, description: beginningOf(description.slice(0, longestDescription * 2), longestDescription) } : null;
}

async function readSkill(path, agent) {
  try {
    return parseSkill(path.split("/").at(-2), (await readTextFile(path)) ?? "", agent);
  } catch {
    return null;
  }
}

export async function readSkills({ agent, folder }) {
  const { personal, own } = folders[agent] ?? { personal: [], own: [] };
  const paths = [...personal.map((path) => `${home()}/${path}`), ...own.map((path) => `${folder}/${path}`)];
  if (!paths.length) return [];
  const { stdout } = await exec("find", ["-L", ...paths, "-mindepth", "2", "-maxdepth", "2", "-name", "SKILL.md", "-type", "f", "-size", "-1024k"]);
  const files = stdout.split("\n").filter((line) => line.endsWith("/SKILL.md") && paths.some((path) => line.startsWith(`${path}/`)));
  const found = (await Promise.all(files.map((path) => readSkill(path, agent)))).filter(Boolean);
  return [...new Map(found.map((skill) => [skill.name, skill])).values()].sort((first, second) => first.name.localeCompare(second.name));
}

const hasSkill = (skills, name) => skills.some((skill) => skill.name === name);

export function skillProblem(agent, name, skills) {
  return !name || hasSkill(skills, name) ? null : `${agentNames[agent] ?? agent} can't find the skill ${name}`;
}

export const subtaskSkill = (chosen, inherited, skills) => chosen ?? (hasSkill(skills, inherited) ? inherited : "");

export const skillRequest = (name) => `Before anything else, load the skill "${name}" with your skill tool, even if the task looks simple. Then do the task by following that skill from its first step to its last. If the skill doesn't load, say so in your final answer.`;
