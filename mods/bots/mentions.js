export const everyone = ["everyone", "all"];

const mentionBeforeCursor = /(?:^|[^\w@./-])@([\w-]*)$/;

const fenceMarks = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]) +)*(`{3,}(?!.*`)|~{3,})/d;
export const restOfAddress = String.raw`(?:(?![,;:!?)*\]—–]{1,20}@)[^\s<>])+`;
export const mentionedName = String.raw`([\w-]+)(?![\w-]|\/\w)`;
const codeOrAddress = new RegExp(String.raw`\\${"`"}|(?<!${"`"})(${"`"}+)(?!${"`"})[\s\S]+?(?<!${"`"})\1(?!${"`"})|\b(?<!@[\w-]{1,64}\/)(?:https?:\/\/|www\.)${restOfAddress}`, "g");
const calls = new RegExp(String.raw`(?:^|[^\w@./-])@${mentionedName}`, "g");

export const isQuoted = (line) => /^ {0,3}>/.test(line);

const hidden = (text) => "`".repeat(text.length);

const indentOf = (line) => line.search(/\S|$/);

const closes = (line, marks, column) => indentOf(line) <= column + 3 && line.trim().length >= marks.length && line.trim() === marks[0].repeat(line.trim().length);

const isLeft = (line, column) => line.trim() && indentOf(line) < column;

function endOfFence(lines, start, open) {
  const opening = lines[start].match(fenceMarks);
  if (!opening) return -1;
  const { 1: marks } = opening;
  const [column] = opening.indices[1];
  const known = open.get(marks[0]);
  if (known && marks.length >= known.length && column <= known.column) return -1;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (closes(lines[index], marks, column)) return index;
    if (isLeft(lines[index], column)) return -1;
  }
  open.set(marks[0], { length: marks.length, column });
  return -1;
}

function withoutFences(lines) {
  const shown = [];
  const open = new Map();
  while (shown.length < lines.length) {
    const start = shown.length;
    const end = endOfFence(lines, start, open);
    if (end < 0) shown.push(lines[start]);
    lines.slice(start, end + 1).forEach((line) => shown.push(hidden(line)));
  }
  return shown;
}

const withoutSpans = (text) => text.replace(codeOrAddress, hidden);

const inLines = (text) => text.split("\n").map((line) => (/^\s*\|/.test(line) ? line.split("|").map(withoutSpans).join("|") : withoutSpans(line))).join("\n");

const inParagraphs = (text) => text.split(/(\n\s*\n)/).map(withoutSpans).join("");

export function withoutCode(text) {
  const shown = withoutFences(text.split("\n")).join("\n");
  const paragraphs = inParagraphs(shown);
  return [...inLines(shown).matchAll(/`+|[^`]+/g)].map(({ 0: part, index }) => (part[0] === "`" ? paragraphs.slice(index, index + part.length) : part)).join("");
}

const withoutQuotes = (text) => text.split("\n").map((line) => (isQuoted(line) ? hidden(line) : line)).join("\n");

export const calledNames = (text) => [...withoutQuotes(withoutCode(text)).matchAll(calls)].map((match) => match[1].toLowerCase());

export function activeMention(text, cursor) {
  const match = text.slice(0, cursor).match(mentionBeforeCursor);
  if (!match) return null;
  return { start: cursor - match[1].length - 1, query: match[1].toLowerCase() };
}

export function mentionOptions(query, members, shownOf = (name) => name) {
  const mentionable = members.map((name) => ({ name, shown: shownOf(name), wholeRoom: false })).filter(({ shown }) => /^[\w-]+$/.test(shown));
  const wholeRoom = everyone.filter((name) => !members.includes(name)).slice(0, 1).map((name) => ({ name, shown: name, wholeRoom: true }));
  return [...mentionable, ...wholeRoom].filter(({ name, shown }) => [name, shown].some((written) => written.toLowerCase().startsWith(query)));
}

export function highlightedIndex(options, query, chosen) {
  const chosenIndex = options.findIndex((option) => option.name === chosen);
  if (chosenIndex >= 0) return chosenIndex;
  return Math.max(0, options.findIndex(({ name, shown }) => [name, shown].some((written) => written.toLowerCase() === query)));
}

export function mentionReplacement(mention, cursor, name, text) {
  const end = text[cursor] === " " ? cursor + 1 : cursor;
  return { range: { start: mention.start, end }, text: `@${name} ` };
}

export function followDismissed(dismissed, text) {
  if (!dismissed) return null;
  const before = dismissed.text;
  const shortest = Math.min(before.length, text.length);
  let sameStart = 0;
  while (sameStart < shortest && before[sameStart] === text[sameStart]) sameStart += 1;
  let sameEnd = 0;
  while (sameEnd < shortest - sameStart && before.at(-1 - sameEnd) === text.at(-1 - sameEnd)) sameEnd += 1;
  if (dismissed.start < sameStart) return { start: dismissed.start, text };
  if (dismissed.start >= before.length - sameEnd) return { start: dismissed.start + text.length - before.length, text };
  return null;
}
