import { exec } from "herdr";
import { readOpenTools } from "./open-tools.js";

const attempts = 6;
const lateFile = 2;
const largestFile = 400000;
const mostChanges = 400;
const invisible = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\u00a0\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u200a\u202f\u205f\u2800\u3000\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const reordering = /[\u202a-\u202e\u2066-\u2069]/;
const asksToApprove = /^\s*(Do you want|Would you like) to\b/;
const approvesNoCommand = /^(Trust this folder|Do you trust the files in this folder|Allow external CLAUDE\.md file imports|Detected a custom API key)/;
const asksThePerson = ["AskUserQuestion", "AskUser"];
const approvesNothing = ["Agent", "Task", "EnterPlanMode"];
const kinds = [
  [/^Bash command/, (name) => name === "Bash"],
  [/^(Edit|Create|Overwrite) file/, (name) => ["Edit", "Write"].includes(name)],
  [/^Edit notebook/, (name) => name === "NotebookEdit"],
  [/^Read file/, (name) => name === "Read"],
  [/^Fetch/, (name) => name === "WebFetch"],
  [/^Tool use/, (name) => name === "WebSearch" || name.startsWith("mcp__")],
  [/^(Ready to code|Exit plan mode)/, (name) => name === "ExitPlanMode"],
];
const tableBorder = /^\s*[┌├└][─┬┼┴]+[┐┤┘]\s*$/m;
const marks = [/^/, /^\s*\d+/, /^\s*\d*\s*[+-]/];

const packed = (text) => text.replace(/\s+/g, "");
const linesOf = (text) => String(text ?? "").split("\n");
const kindOf = (title) => kinds.find(([pattern]) => pattern.test(title))?.[1];

function readableRows(text, forms = [/^/]) {
  return linesOf(text).filter((line) => line.trim()).map((line) => forms.map((form) => packed(line.replace(form, ""))).filter(Boolean));
}

function runsFrom(rows, index, wanted) {
  if (!wanted) return true;
  return (rows[index] ?? []).some((part) => wanted.startsWith(part) && runsFrom(rows, index + 1, wanted.slice(part.length)));
}

const hasRun = (rows, wanted) => rows.some((_row, index) => runsFrom(rows, index, wanted));

function hasCommand({ inside, dashes }, { command }) {
  const wanted = packed(command);
  if (!wanted || invisible.test(command)) return false;
  return dashes ? packed(inside) === wanted : hasRun(readableRows(inside, [/^/, /^\s*\$/]), wanted);
}

function changedLines(before, after) {
  const [old, written] = [linesOf(before), linesOf(after)];
  const first = written.findIndex((line, index) => line !== old[index]);
  if (first < 0) return old.slice(written.length);
  const shortest = Math.min(old.length, written.length) - first;
  const same = Array.from({ length: shortest }, (_line, index) => old.at(-1 - index) === written.at(-1 - index)).indexOf(false);
  const last = same < 0 ? shortest : same;
  const [removed, added] = [old, written].map((lines) => lines.slice(first, lines.length - last));
  const [known, kept] = [new Set(removed), new Set(added)];
  const changed = [...removed.filter((line) => !kept.has(line)), ...added.filter((line) => !known.has(line))];
  return changed.length ? changed : [...removed, ...added];
}

async function savedFile(path) {
  const file = await exec("head", ["-c", String(largestFile), "--", path]);
  return file.code === 0 ? file.stdout : "";
}

async function linesToShow(name, input) {
  if (name === "Edit") return changedLines(input.old_string, input.new_string);
  if (name === "NotebookEdit") return linesOf(input.new_source);
  return changedLines(await savedFile(input.file_path), input.content);
}

async function hasChange({ text, inside, dashes }, name, input) {
  const path = input.file_path ?? input.notebook_path;
  if (!dashes || typeof path !== "string" || !text.includes(path.split("/").at(-1))) return false;
  const lines = (await linesToShow(name, input)).filter((line) => line.trim());
  const rows = readableRows(inside, marks);
  return lines.length <= mostChanges && lines.every((line) => !reordering.test(line) && hasRun(rows, packed(line)));
}

function formatted(value) {
  if (Array.isArray(value)) return `[${value.map(formatted).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.entries(value).map(([key, inner]) => `${key}:${formatted(inner)}`).join(",")}}`;
}

function hasValues({ inside }, input) {
  const rows = readableRows(inside);
  return Object.entries(input).every(([key, value]) => {
    const forms = [formatted(value), ...(typeof value === "string" ? [value] : [])];
    return !invisible.test(forms.at(-1)) && forms.some((form) => hasRun(rows, packed(`${key}:${form}`)));
  });
}

function hasSearch({ inside }, { query, ...more }) {
  return !Object.keys(more).length && !invisible.test(query) && packed(inside) === packed(`WebSearch(${JSON.stringify(query)})`);
}

function hasPath({ inside }, { file_path: path }) {
  const shown = packed(inside);
  return !invisible.test(path) && (shown === packed(`Read(${path})`) || shown.startsWith(packed(`Read(${path}·lines`)));
}

const wordsOf = (text) => text.replace(/[^\p{L}\p{N}]/gu, "");

function withWholeCells(text) {
  return text.split(tableBorder).map((part) => {
    const rows = linesOf(part).filter((line) => line.trim()).map((line) => line.split("│"));
    const isTable = rows.length > 0 && rows.every((cells) => cells.length > 1 && cells.length === rows[0].length);
    return isTable ? rows[0].map((_cell, index) => rows.map((cells) => cells[index]).join("")).join("") : part;
  }).join("\n");
}

function hasPlan({ inside, dashes }, { plan }) {
  if (!plan) return !dashes;
  const shown = wordsOf(withWholeCells(inside));
  const lines = linesOf(plan).filter((line) => !line.trim().startsWith("```"));
  return dashes > 0 && lines.every((line) => [line, line.replace(/\]\([^)]*\)/g, "]")].some((form) => shown.includes(wordsOf(form))));
}

function isShown(request, { name, input }) {
  if (typeof input.command === "string") return hasCommand(request, input);
  if (["Edit", "Write", "NotebookEdit"].includes(name)) return hasChange(request, name, input);
  if (name === "ExitPlanMode") return hasPlan(request, input);
  if (name === "WebSearch") return hasSearch(request, input);
  if (name === "Read") return hasPath(request, input);
  return hasValues(request, input);
}

const isAsked = ({ text }, { questions }) => [questions].flat().some((asked) => Boolean(asked?.question) && packed(text).includes(packed(asked.question)));

async function isWhole(bot, request, attempt) {
  const isApproval = request.dashes > 0 || Boolean(kindOf(request.title)) || asksToApprove.test(linesOf(request.text).at(-1));
  if (bot.agent === "claude" && approvesNoCommand.test(request.title)) return true;
  if (!isApproval && request.isQuestion) return true;
  const open = (await readOpenTools(bot)).filter(({ name }) => !approvesNothing.includes(name));
  const asking = open.filter(({ name }) => asksThePerson.includes(name));
  if (request.isQuestion && asking.some(({ input }) => isAsked(request, input))) return true;
  const isKind = kindOf(request.title) ?? (() => true);
  const tools = open.filter((tool) => !asking.includes(tool) && isKind(tool.name));
  const shown = await Promise.all(tools.map((tool) => isShown(request, tool)));
  if (shown.includes(true)) return true;
  return !isApproval && !tools.length && (asking.length > 0 || (bot.agent === "claude" && attempt >= lateFile));
}

export async function proofOf(bot, { request }) {
  if (request.isCut || request.dashes % 2) return "partial";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await isWhole(bot, request, attempt).catch(() => false)) return "whole";
    await exec("sleep", ["0.4"]);
  }
  return "partial";
}
