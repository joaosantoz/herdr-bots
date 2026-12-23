import { exec } from "herdr";
import { readOpenTools } from "./open-tools.js";

const attempts = 6;
const largestFile = 400000;
const invisible = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\u00a0\u115f\u1160\u2000-\u200a\u202f\u205f\u2800\u3000\u3164\uffa0]/u;
const reordering = /[\u202a-\u202e\u2066-\u2069]/;
const asksToApprove = /^\s*(Do you want|Would you like) to\b/;
const asksToTrust = /trust .*folder|external CLAUDE\.md file imports/i;
const asksThePerson = ["AskUserQuestion", "AskUser"];
const runsOthers = ["Agent", "Task"];
const fileTools = ["Edit", "Write"];
const kinds = [
  [/^Bash command/, (name) => name === "Bash"],
  [/^(Edit|Create|Overwrite) file/, (name) => fileTools.includes(name)],
  [/^Fetch/, (name) => name === "WebFetch"],
  [/^Tool use/, (name) => name.startsWith("mcp__")],
  [/^(Ready to code|Exit plan mode)/, (name) => name === "ExitPlanMode"],
];

const packed = (text) => text.replace(/\s+/g, "");
const linesOf = (text) => String(text ?? "").split("\n");
const kindOf = (title) => kinds.find(([pattern]) => pattern.test(title))?.[1];

function hasCommand({ inside, dashes }, { command }) {
  if (typeof command !== "string" || !packed(command) || invisible.test(command)) return false;
  return dashes ? packed(inside) === packed(command) : packed(inside).includes(packed(command));
}

async function changedLines(name, { file_path: path, content, old_string: before, new_string: after }) {
  if (name === "Edit") return [...linesOf(before), ...linesOf(after)];
  const file = await exec("head", ["-c", String(largestFile), path]);
  const [saved, written] = [linesOf(file.code === 0 ? file.stdout : ""), linesOf(content)];
  const [known, kept] = [new Set(saved), new Set(written)];
  return [...written.filter((line) => !known.has(line)), ...saved.filter((line) => !kept.has(line))];
}

async function hasChange({ text, inside }, { name, input }) {
  if (typeof input.file_path !== "string" || !text.includes(input.file_path.split("/").at(-1))) return false;
  const lines = await changedLines(name, input);
  const shown = [/^\s*\d*/, /^\s*\d*\s*[+-]?/].map((mark) => packed(linesOf(inside).map((line) => line.replace(mark, "")).join("")));
  return lines.every((line) => !reordering.test(line) && shown.some((part) => part.includes(packed(line))));
}

function valuesOf(value, key = "") {
  if (value === null || value === undefined) return [];
  if (typeof value === "object") return Object.entries(value).flatMap(([name, inner]) => valuesOf(inner, name));
  return [[key, value]];
}

function hasValues({ inside }, input) {
  const shown = packed(inside);
  const values = valuesOf(input);
  return values.length > 0 && values.every(([key, value]) => {
    if (typeof value !== "string") return shown.includes(`${key}:${value}`) || shown.includes(`"${key}":${value}`);
    return !invisible.test(value) && (shown.includes(packed(value)) || shown.includes(packed(JSON.stringify(value).slice(1, -1))));
  });
}

const wordsOf = (text) => text.replace(/[^\p{L}\p{N}]/gu, "");

function hasPlan({ inside, dashes }, { plan }) {
  const last = linesOf(plan).map(wordsOf).filter(Boolean).at(-1) ?? "";
  return !last || (dashes > 0 && wordsOf(inside).includes(last));
}

function isShown(request, { name, input }) {
  if (typeof input.command === "string") return hasCommand(request, input);
  if (fileTools.includes(name) && request.dashes) return hasChange(request, { name, input });
  if (name === "ExitPlanMode") return hasPlan(request, input);
  return hasValues(request, input);
}

const isAsked = ({ text }, { questions }) => [questions].flat().some((asked) => Boolean(asked?.question) && packed(text).includes(packed(asked.question)));

async function isWhole(bot, request) {
  const kind = kindOf(request.title) ?? (() => true);
  const isApproval = request.dashes > 0 || Boolean(kindOf(request.title)) || asksToApprove.test(linesOf(request.text).at(-1));
  if (!isApproval && (request.isQuestion || asksToTrust.test(request.text))) return true;
  const open = (await readOpenTools(bot)).filter(({ name }) => !runsOthers.includes(name));
  const tools = open.filter(({ name }) => !asksThePerson.includes(name) && kind(name));
  const shown = await Promise.all(tools.map((tool) => isShown(request, tool)));
  if (shown.includes(true)) return true;
  const asking = open.filter(({ name }) => asksThePerson.includes(name));
  if (request.isQuestion && asking.some(({ input }) => isAsked(request, input))) return true;
  return !isApproval && !tools.length && (bot.agent === "claude" || asking.length > 0);
}

export async function proofOf(bot, { request }) {
  if (request.isCut || request.dashes % 2) return "partial";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await isWhole(bot, request)) return "whole";
    await exec("sleep", ["0.4"]);
  }
  return "partial";
}
