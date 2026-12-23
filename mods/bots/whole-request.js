import { exec, home } from "herdr";
import { readOpenTools } from "./open-tools.js";

const attempts = 6;
const largestFile = 400000;
const invisible = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\u00a0\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u200a\u202f\u205f\u2800\u3000\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const hiddenInFile = /[\u034f\u115f\u1160\u2800\u3164\uffa0\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e01ef}]/u;
const partsOfEmoji = /(?<=\p{Extended_Pictographic}\p{Emoji_Modifier}?\ufe0f?)[\ufe0f\u200d]/gu;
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
const gap = /^\s*\.\.\.\s*$/m;
const listMark = /^\s*(\d{1,9}|[a-z]{1,4})[.)]\s+/;
const compareFile = `[ -e "$1" ] || set -- /dev/null "$2"
printf '%s\\n' "$2" | { exec 3<&0; { cat -- "$1"; echo; } | diff -a -d - /dev/fd/3; }`;

const packed = (text) => text.replace(/\s+/g, "");
const wordsOf = (text) => text.replace(/[^\p{L}\p{N}]/gu, "");
const linesOf = (text) => String(text ?? "").split("\n");
const filled = (text) => linesOf(text).filter((line) => line.trim());
const kindOf = (title) => kinds.find(([pattern]) => pattern.test(title))?.[1];

function isMadeOf(text, parts) {
  const rests = parts.reduce((left, endingsOf) => [...new Set(left.flatMap(endingsOf))], [text]);
  return rests.includes("");
}

const writers = ["Edit", "Write", "NotebookEdit"];
const withoutEmojiParts = (text) => text.replace(partsOfEmoji, "");
const isHidden = (value) => invisible.test(withoutEmojiParts(value));

function textsOf(value) {
  if (typeof value === "string") return [value];
  return Object.entries(value ?? {}).flatMap(([key, inner]) => [key, ...textsOf(inner)]);
}

function hidesPart({ title }, { name, input }) {
  if (writers.includes(name)) return invisible.test(input.file_path ?? input.notebook_path ?? "") || textsOf(input).some((text) => hiddenInFile.test(text));
  if (name === "WebSearch" && Object.keys(input).length > 1) return true;
  return textsOf(input).some(isHidden) || (input.dangerouslyDisableSandbox === true && !/sandbox/i.test(title));
}

const after = (forms) => (rest) => forms.filter((form) => rest.startsWith(form)).map((form) => rest.slice(form.length));

function hasCommand({ text, inside, dashes }, { command }) {
  const rows = filled(text).slice(1);
  const shown = dashes ? [inside] : [rows.join(""), rows.slice(0, -1).join("")];
  return Boolean(packed(command)) && shown.some((part) => packed(withoutEmojiParts(part)) === packed(withoutEmojiParts(command)));
}

function linesOfHunk(hunk, signs) {
  const rows = filled(hunk);
  const start = rows.map((row) => row.match(/^\s*\d+ /)?.[0].length).find(Boolean) ?? 0;
  return rows.reduce((lines, row) => {
    const [sign, text] = [signs ? row.charAt(start) : "", row.slice(start + signs)];
    if (/^\s*\d+\s*$/.test(row.slice(0, start))) return [...lines, { sign, text }];
    return [...lines.slice(0, -1), { sign: lines.at(-1)?.sign ?? "", text: `${lines.at(-1)?.text ?? row}${text}` }];
  }, []);
}

const linesOfCard = (inside, signs) => inside.split(gap).flatMap((hunk) => linesOfHunk(hunk, signs));
const joined = (lines) => packed(lines.map(({ text }) => text).join(""));

function pathsOf(path, folder) {
  const [file, base] = [path, folder].map((place) => place.split("/"));
  const same = base.findIndex((name, index) => name !== file[index]);
  const shared = same < 0 ? base.length : same;
  return [path, path.replace(`${home()}/`, "~/"), [...base.slice(shared).map(() => ".."), ...file.slice(shared)].join("/")].map(packed);
}

async function editedFile({ file_path: path, old_string: old, new_string: text, replace_all: isEverywhere }) {
  const file = await exec("head", ["-c", String(largestFile), "--", path]);
  if (file.code !== 0 || file.stdout.length >= largestFile || !old || !file.stdout.includes(old)) return null;
  return isEverywhere ? file.stdout.replaceAll(old, () => text) : file.stdout.replace(old, () => text);
}

async function hasSameChanges(inside, { file_path: path }, content) {
  if (content === null || content.length > largestFile) return false;
  const { stdout } = await exec("sh", ["-c", compareFile, "sh", path, content]);
  const changed = linesOf(stdout).filter((line) => /^[<>] /.test(line)).map((line) => ({ sign: line.startsWith("<") ? "-" : "+", text: line.slice(2) }));
  const shown = linesOfCard(inside, 1).filter(({ sign }) => sign.trim());
  const [wanted, seen] = [changed, shown].map((lines) => lines.filter(({ text }) => text.trim()).map(({ sign, text }) => sign + packed(text)).sort().join("\n"));
  return Boolean(wanted) && wanted === seen && !changed.some(({ text }) => hiddenInFile.test(text));
}

async function hasChange(bot, { title, text, inside, dashes }, name, input) {
  const path = input.file_path ?? input.notebook_path;
  const rows = filled(text);
  if (!dashes || typeof path !== "string" || invisible.test(path)) return false;
  if (![2, 3, 4].some((end) => pathsOf(path, bot.folder).includes(packed(rows.slice(1, end).join(""))))) return false;
  const written = input.content ?? input.new_source ?? input.new_string;
  const isNew = title.startsWith("Create file") && !input.old_string;
  if (isNew) return !hiddenInFile.test(written) && joined(linesOfCard(inside, 0)) === packed(written);
  if (name === "NotebookEdit") return input.edit_mode !== "delete" && !hiddenInFile.test(written) && joined(linesOfCard(inside, 1).filter(({ sign }) => sign !== "-")) === packed(written);
  return hasSameChanges(inside, input, name === "Edit" ? await editedFile(input) : input.content);
}

function formatted(value) {
  if (Array.isArray(value)) return `[${value.map(formatted).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.entries(value).map(([key, inner]) => `${key}:${formatted(inner)}`).join(",")}}`;
}

function hasValues({ text, inside, dashes }, name, input) {
  const server = wordsOf(name.match(/^mcp__(.+?)__/)?.[1] ?? "").toLowerCase();
  if (!wordsOf(filled(text)[1] ?? "").toLowerCase().startsWith(server)) return false;
  const values = Object.entries(input).map(([key, value]) => [formatted(value), ...(typeof value === "string" ? [value] : [])].map((form) => `${key}:${form}`));
  return values.length ? dashes > 0 && isMadeOf(packed(inside), values.map((forms) => after(forms.map(packed)))) : dashes === 0 && Boolean(server);
}

function hasSearch({ inside }, { query }) {
  return packed(inside) === packed(`WebSearch(${JSON.stringify(query)})`);
}

function hasPath({ inside }, { file_path: path, ...more }) {
  const shown = packed(inside);
  return !invisible.test(path) && (Object.keys(more).length ? shown.startsWith(packed(`Read(${path}·`)) : shown === packed(`Read(${path})`));
}

function withWholeCells(text) {
  return text.split(tableBorder).map((part) => {
    const rows = filled(part).map((line) => line.split("│"));
    const isTable = rows.length > 0 && rows.every((cells) => cells.length > 1 && cells.length === rows[0].length);
    return isTable ? rows[0].map((_cell, index) => rows.map((cells) => cells[index]).join("")).join("") : part;
  }).join("\n");
}

function planLine(line) {
  const whole = after([wordsOf(line)]);
  if (!listMark.test(line)) return whole;
  const body = after([wordsOf(line.replace(listMark, ""))]);
  return (rest) => {
    const mark = rest.match(/^(\d{1,9}|[a-z]{1,4})/)?.[0] ?? "";
    return [...whole(rest), ...Array.from(mark, (_letter, index) => body(rest.slice(index + 1))).flat()];
  };
}

function hasPlan({ title, text, inside, dashes }, { plan, planFilePath, allowedPrompts = [], ...more }) {
  if (Object.keys(more).length || !allowedPrompts.every(({ prompt }) => wordsOf(text).replace(wordsOf(inside), "").includes(wordsOf(prompt)))) return false;
  if (!plan) return !dashes && title.startsWith("Exit plan mode");
  const lines = linesOf(plan).filter((line) => !/^\s*(```|~~~)[\w+#.-]*\s*$/.test(line));
  return dashes > 0 && isMadeOf(wordsOf(withWholeCells(inside)), lines.map(planLine));
}

function isShown(bot, request, { name, input }) {
  if (writers.includes(name)) return hasChange(bot, request, name, input);
  if (name === "ExitPlanMode") return hasPlan(request, input);
  if (name === "WebSearch") return hasSearch(request, input);
  if (name === "Read") return hasPath(request, input);
  if (typeof input.command === "string" && !name.startsWith("mcp__")) return hasCommand(request, input);
  return hasValues(request, name, input);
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
  if (tools.some((tool) => hidesPart(request, tool))) return false;
  const shown = await Promise.all(tools.map((tool) => isShown(bot, request, tool)));
  if (!tools.length) return !isApproval && (asking.length > 0 || (bot.agent === "claude" && attempt === attempts - 1));
  const isAnyEnough = request.dashes > 0 || !tools.some(({ input }) => typeof input.command === "string");
  return isAnyEnough ? shown.includes(true) : shown.every(Boolean);
}

export const proofNow = (bot, question) => proofOf(bot, question, attempts - 1);

export async function proofOf(bot, { request }, first = 0) {
  if (request.isCut || request.dashes % 2) return "partial";
  for (let attempt = first; attempt < attempts; attempt += 1) {
    if (await isWhole(bot, request, attempt).catch(() => false)) return "whole";
    await exec("sleep", ["0.4"]);
  }
  return "partial";
}
