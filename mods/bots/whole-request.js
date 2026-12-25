import { exec, home } from "herdr";
import { antigravityFields, antigravityNotes, canDrawTitle, isAntigravityKind, isShownByAntigravity } from "./antigravity-request.js";
import { readOpenTools, requestKey, tooLong } from "./open-tools.js";
import { recordsAreOn } from "./permission-records.js";

const attempts = 6;
const largestFile = 400000;
const invisible = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\u00a0\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u200a\u202f\u205f\u2800\u3000\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const hiddenInFile = /[\u00ad\u061c\u200c\u2063\u034f\u115f\u1160\u2800\u3164\uffa0\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e01ef}]/u;
const partsOfEmoji = /(?<=\p{Extended_Pictographic}\p{Emoji_Modifier}?\ufe0f?)[\ufe0f\u200d]/gu;
const asksToApprove = /^\s*(Do you want|Would you like) to\b/;
const approvesNoCommand = /^(Trust this folder|Enter plan mode|Make auto mode your default permission mode|Do you trust the files in this folder|Allow external CLAUDE\.md file imports|Detected a custom API key)/;
const asksThePerson = ["AskUserQuestion", "AskUser"];
const approvesNothing = ["Agent", "Task", "EnterPlanMode"];
const kinds = [
  [/^Bash command/, (name) => name === "Bash"],
  [/^Monitor$/, (name) => name === "Monitor"],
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

const writers = ["Edit", "Write", "NotebookEdit", "edit_file", "write_file"];
const commandFields = { command: "string", description: "string", timeout: "number", run_in_background: "boolean", dangerouslyDisableSandbox: "boolean" };
const fields = {
  Edit: { file_path: "string", old_string: "string", new_string: "string", replace_all: "boolean" },
  Write: { file_path: "string", content: "string" },
  NotebookEdit: { notebook_path: "string", cell_id: "string", new_source: "string", cell_type: "string", edit_mode: "string" },
  Monitor: { command: "string", description: "string", timeout_ms: "number", persistent: "boolean" },
  Read: { file_path: "string", offset: "number", limit: "number", pages: "string", allow_large: "boolean" },
  WebSearch: { query: "string", mode: "string", allowed_domains: "list", blocked_domains: "list" },
};
const droidCommandFields = { command: "string", summary: "string", riskLevel: "string", timeout: "number" };
const longestSummary = 300;
const longestValue = 200;
const longestField = 60;
const mostUnknown = 3;
const cellChanges = { replace: "Replace cell contents for cell", insert: "Insert new cell for cell", delete: "Delete cell for cell" };
const withoutEmojiParts = (text) => text.replace(partsOfEmoji, "");
const isHidden = (value) => invisible.test(withoutEmojiParts(value));

function textsOf(value) {
  if (typeof value === "string") return [value];
  return Object.entries(value ?? {}).flatMap(([key, inner]) => [key, ...textsOf(inner)]);
}

const isCommand = ({ name, input }) => typeof input.command === "string" && !name.startsWith("mcp__");

function typeOf(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? "list" : typeof value;
}

function knownFields({ agent }, { name, input }) {
  if (agent === "antigravity") return antigravityFields[name] ?? null;
  if (isCommand({ name, input }) && agent === "droid") return droidCommandFields;
  return fields[name] ?? (isCommand({ name, input }) ? commandFields : null);
}

const cut = (text, longest) => (text.length > longest ? `${text.slice(0, longest)}…` : text);
const visible = (text) => Array.from(text, (letter) => (invisible.test(letter) || letter === "\n" || letter === "\t" ? `\\u{${letter.codePointAt(0).toString(16)}}` : letter)).join("");
const shownField = (field, value) => `${visible(cut(field, longestField))}: ${visible(cut(formatted(value), longestValue))}`;

function unknownFields(bot, tool) {
  const known = knownFields(bot, tool);
  if (!known) return [];
  return Object.entries(tool.input).filter(([field, value]) => !Object.hasOwn(known, field) || typeOf(value) !== known[field]).map(([field, value]) => shownField(field, value));
}

function fewest(told) {
  return told.length > mostUnknown ? [...told.slice(0, mostUnknown), `and ${told.length - mostUnknown} more`] : told;
}

async function partsNotKnown(bot, request, tools) {
  const strange = tools.filter((tool) => unknownFields(bot, tool).length);
  if (!strange.length) return null;
  const shown = await Promise.all(strange.map((tool) => isShown(bot, request, tool)));
  return { unknown: fewest(strange.filter((_tool, index) => shown[index]).flatMap((tool) => unknownFields(bot, tool))) };
}

function cellOf({ cell_id: id = "", cell_type: type, edit_mode: mode = "replace" }) {
  return `${cellChanges[mode]} ${id}${type ? ` (${type})` : ""}`;
}

function droidNotes({ summary, riskLevel, timeout }) {
  return [
    ...(summary === undefined ? [] : [`Summary written by the bot: ${JSON.stringify(summary)}`]),
    ...(riskLevel === undefined ? [] : [`Risk level written by the bot: ${JSON.stringify(riskLevel)}`]),
    ...(timeout === undefined ? [] : [`Time limit in the request, without its unit: ${timeout}`]),
  ];
}

function notesOf({ agent }, { title, text }, { name, input }) {
  if (agent === "antigravity") return antigravityNotes({ name, input });
  if (name === "WebSearch" && input.mode) return [`Search mode: ${input.mode}`];
  if (name === "NotebookEdit" && filled(text).some((row) => isCutCell(row, input))) return [cellOf(input)];
  if (name.startsWith("mcp__") && title.startsWith("Tool use") && filled(text)[1]?.includes("…")) return [`Tool: ${name}`];
  if (!isCommand({ name, input })) return [];
  if (agent === "droid") return droidNotes(input);
  const time = Number(input.timeout ?? input.timeout_ms);
  const limit = time > 0 && input.persistent !== true ? [`Stops after ${time / 1000} s`] : [];
  return [...(input.run_in_background === true ? ["Runs in the background"] : []), ...(input.persistent === true ? ["Runs until it is stopped"] : []), ...limit];
}

function hidesPart({ agent }, { title }, { name, input }) {
  if (agent === "droid" && [input.summary, input.riskLevel].some((text) => text?.length > longestSummary)) return true;
  if (writers.includes(name)) return invisible.test(input.file_path ?? input.notebook_path ?? input.Path ?? "") || textsOf(input).some((text) => hiddenInFile.test(text));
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

function isCutCell(row, input) {
  const [shown, ...cut] = row.split("…");
  return cut.length === 1 && !cut[0].trim() && packed(shown).startsWith(packed(cellChanges[input.edit_mode ?? "replace"] ?? "…")) && packed(cellOf(input)).startsWith(packed(shown));
}

function hasCell(row, inside, input) {
  const { new_source: written = "", edit_mode: mode = "replace" } = input;
  if (packed(row) !== packed(cellOf(input)) && !isCutCell(row, input)) return false;
  if (mode === "delete") return true;
  const lines = mode === "insert" ? linesOfCard(inside, 0) : linesOfCard(inside, 1).filter(({ sign }) => sign !== "-");
  return joined(lines) === packed(written);
}

async function hasChange(bot, { title, text, inside, dashes }, name, input) {
  const path = input.file_path ?? input.notebook_path;
  const rows = filled(text);
  if (!dashes || typeof path !== "string" || invisible.test(path)) return false;
  const end = [2, 3, 4].find((row) => pathsOf(path, bot.folder).includes(packed(rows.slice(1, row).join(""))));
  if (!end) return false;
  if (name === "NotebookEdit") return hasCell(rows[end] ?? "", inside, input);
  const written = input.content ?? input.new_string;
  const isNew = title.startsWith("Create file") && !input.old_string;
  if (isNew) return !hiddenInFile.test(written) && joined(linesOfCard(inside, 0)) === packed(written);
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

function hasSearch({ inside }, { query, allowed_domains: allowed = [], blocked_domains: blocked = [] }) {
  if (allowed.length && blocked.length) return false;
  const only = allowed.length ? `, only allowing domains: ${allowed.join(", ")}` : "";
  const without = blocked.length ? `, blocking domains: ${blocked.join(", ")}` : "";
  return packed(inside) === packed(`WebSearch(${JSON.stringify(query)}${only}${without})`);
}

function linesToRead({ offset, limit, pages }) {
  if (pages !== undefined) return ` · pages ${pages}`;
  if (limit === undefined) return offset === undefined ? "" : ` · from line ${offset}`;
  const first = offset ?? 1;
  return ` · lines ${first}-${first + limit - 1}`;
}

function hasPath({ inside }, input) {
  const isLong = input.allow_large !== undefined || (input.pages !== undefined && (input.offset ?? input.limit) !== undefined);
  const asked = isLong ? formatted(input).slice(1, -1) : `${input.file_path}${linesToRead(input)}`;
  return packed(inside) === packed(`Read(${asked})`);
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
  if (bot.agent === "antigravity") return isShownByAntigravity(request, { name, input }, typeof input.Path === "string" ? pathsOf(input.Path, bot.folder) : []);
  if (writers.includes(name)) return hasChange(bot, request, name, input);
  if (name === "ExitPlanMode") return hasPlan(request, input);
  if (name === "WebSearch") return hasSearch(request, input);
  if (name === "Read") return hasPath(request, input);
  if (isCommand({ name, input })) return hasCommand(request, input);
  return hasValues(request, name, input);
}

const isOnlyQuestion = ({ text }, { questions }) => [questions].flat().some((asked) => Boolean(asked?.question) && packed(text) === packed(asked.question));

const isAsked = ({ text }, { questions }) => [questions].flat().some((asked) => Boolean(asked?.question) && packed(text).includes(packed(asked.question)));

function hasName({ title, text }, { name }) {
  const [shown, ...cut] = (filled(text)[1] ?? "").split("…");
  const row = wordsOf(shown).toLowerCase();
  const [, server, tool] = name.match(/^mcp__(.+?)__(.+)$/) ?? [];
  if (!title.startsWith("Tool use") || !tool) return true;
  const whole = wordsOf(`${server}${tool}tool`).toLowerCase();
  return cut.length ? row.length > wordsOf(server).length && whole.startsWith(row) : row.startsWith(whole);
}

function hasDroidName({ text }, { name, input }) {
  if (isCommand({ name, input })) return name === "Execute";
  const [, server, tool] = name.match(/^mcp__(.+?)__(.+)$/) ?? [];
  if (!tool) return true;
  const whole = wordsOf(`${server}${tool}`).toLowerCase();
  return filled(text).some((row) => [whole, `${whole}tool`].includes(wordsOf(row).toLowerCase()));
}

const missingFor = ({ agent }) => (agent === "claude" && recordsAreOn() ? { isMissing: true } : null);

async function matchingInAntigravity(bot, request) {
  const open = await readOpenTools(bot);
  if (open.some((tool) => hidesPart(bot, request, tool) || textsOf(tool.input).some(canDrawTitle))) return null;
  const tools = open.filter((tool) => isAntigravityKind(request, tool));
  const strange = request.isQuestion ? null : await partsNotKnown(bot, request, tools);
  if (strange) return strange;
  const found = tools.filter((tool) => isShown(bot, request, tool));
  return new Set(found.map(requestKey)).size === 1 ? { tools: found, approves: !request.isQuestion } : null;
}

async function matching(bot, request) {
  if (bot.agent === "antigravity") return matchingInAntigravity(bot, request);
  const isApproval = request.dashes > 0 || Boolean(kindOf(request.title)) || asksToApprove.test(linesOf(request.text).at(-1));
  if (!isApproval && !request.isQuestion && bot.agent === "claude" && approvesNoCommand.test(request.title)) return { tools: [], approves: true };
  const isOnlyAsked = !isApproval && request.isQuestion;
  const open = (await readOpenTools(bot).catch((error) => {
    if (isOnlyAsked) return [];
    throw error;
  })).filter(({ name }) => !approvesNothing.includes(name));
  const asking = open.filter(({ name }) => asksThePerson.includes(name));
  const asked = asking.filter(({ input }) => isAsked(request, input));
  if (isOnlyAsked || (request.isQuestion && asked.length)) return { tools: asked, approves: false };
  if (open.some(({ name }) => name === tooLong)) return null;
  const isKind = kindOf(request.title) ?? (() => true);
  const tools = open.filter((tool) => !asking.includes(tool) && isKind(tool.name));
  const isDroid = bot.agent === "droid";
  const answerable = isDroid ? asking.filter(({ input }) => isOnlyQuestion(request, input)) : asking;
  if (!tools.length) return !isApproval && answerable.length ? { tools: answerable, approves: false } : missingFor(bot);
  const strange = await partsNotKnown(bot, request, tools);
  if (strange) return strange;
  if (tools.some((tool) => hidesPart(bot, request, tool))) return null;
  const shown = await Promise.all(tools.map((tool) => (isDroid ? hasDroidName(request, tool) : hasName(request, tool)) && isShown(bot, request, tool)));
  const found = tools.filter((_tool, index) => shown[index]);
  if (isDroid && new Set(found.map((tool) => notesOf(bot, request, tool).join("\n"))).size > 1) return null;
  if (found.some((tool) => tool.isRecord) && new Set(found.map(requestKey)).size > 1) return null;
  const isAnyEnough = !isDroid && (request.dashes > 0 || !tools.some(isCommand));
  return found.length && (isAnyEnough || found.length === tools.length) ? { tools: found, approves: true } : null;
}

const idsOf = (tools) => (tools.every(({ id }) => id) ? tools.map(({ id }) => id).sort() : []);

export const unproven = { proof: "partial", approves: true, ids: [], notes: [], unknown: [] };

export async function prove(bot, { request }, first = 0) {
  if (request.isCut || request.dashes % 2) return unproven;
  let unknown = [];
  let isMissing = false;
  for (let attempt = first; attempt < attempts; attempt += 1) {
    const found = await matching(bot, request).catch(() => null);
    unknown = found?.unknown ?? [];
    isMissing = Boolean(found?.isMissing);
    if (found?.tools) return { proof: "whole", approves: found.approves, ids: idsOf(found.tools), notes: [...new Set(found.tools.flatMap((tool) => notesOf(bot, request, tool)))], unknown };
    await exec("sleep", ["0.4"]);
  }
  return { ...unproven, unknown, ...(isMissing && { isMissing }) };
}

const reviewRows = ["Submit answers", "Cancel"];
const lastRows = ["Next", "Submit"];
const rowOf = ({ label, description }) => packed(`${label}${description ?? ""}`);

function isReview({ text }, options, questions) {
  const [first = ""] = filled(text);
  return questions.length > 1 && options.map(({ label }) => label).join("\n") === reviewRows.join("\n") && questions.some(({ header }) => Boolean(header) && first.trim().startsWith(`${header}:`));
}

function isStep({ text }, options, { question, options: given, multiSelect }) {
  if (!question || !Array.isArray(given) || packed(text) !== packed(question)) return false;
  const [rows, others] = [options.slice(0, given.length), options.slice(given.length)];
  if (rows.length !== given.length || rows.some((row, index) => rowOf(row) !== rowOf(given[index]))) return false;
  if (!multiSelect) return others.length === 0 || (others.length === 1 && others[0].free);
  const typed = others.filter(({ checked }) => checked !== null);
  const ends = others.filter(({ checked }) => checked === null);
  return typed.length <= 1 && ends.length === 1 && lastRows.includes(ends[0].label);
}

// Only what this returns can be answered from the phone, so any doubt is null.
export async function askedQuestion(bot, { request, options }) {
  if (bot.agent !== "claude" || !request.isQuestion || request.isCut || request.dashes) return null;
  const open = (await readOpenTools(bot)).filter(({ name }) => !approvesNothing.includes(name));
  const asked = open.filter(({ name, input }) => name === "AskUserQuestion" && Array.isArray(input.questions) && (isReview(request, options, input.questions) || input.questions.some((step) => isStep(request, options, step))));
  if (asked.length !== 1 || !asked[0].id) return null;
  const looksLikeApproval = Boolean(kindOf(request.title)) || asksToApprove.test(linesOf(request.text).at(-1));
  return looksLikeApproval && open.length > 1 ? null : asked[0];
}

export const proveNow = (bot, question) => prove(bot, question, attempts - 1);
