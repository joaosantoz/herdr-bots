import { withCurrentNames } from "./labels.js";
import { beginningOf } from "./requests.js";

const readPerShown = 4;
const fence = /^\s*```[^`]*$/;
const quoteMark = /^\s*(?:>\s?)+/;
const headingMark = /^\s*#{1,6}\s+/;
const listMarks = [/^\s*[-*+]\s+/, /^\s*\d+\.\s+/];
const pairs = /(?:```|`)([^`\n]+)(?:```|`)|\*\*(?<![\p{L}\p{N}]\*\*)(?=[^\s./\\])(.*?[^\s*])\*\*|__(?<![\p{L}\p{N}_]__)(?=\S)(.*?[^\s_])__(?![\p{L}\p{N}_]|\.[\p{L}\p{N}])|\*(?<![\p{L}\p{N}*]\*)(?=[^\s*./\\])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])|_(?<![\p{L}\p{N}_]_)(?=[^\s_])(.*?[^\s_])_(?![\p{L}\p{N}_])/gu;
const hasPairs = /[`*_]/;

const unpaired = (line) => !hasPairs.test(line) ? line : line.replace(pairs, (_all, code, ...inner) => code ?? unpaired(inner.slice(0, 4).find((text) => text !== undefined)));

function withoutListMark(line, index, lines) {
  const mark = listMarks.find((each) => each.test(line) && [lines[index - 1], lines[index + 1]].some((other) => each.test(other ?? "")));
  return mark ? line.replace(mark, "") : line;
}

function fenced(lines) {
  let isOpen = false;
  return lines.map((line) => {
    const isFence = fence.test(line);
    if (isFence) isOpen = !isOpen;
    return { isFence, isCode: isOpen && !isFence };
  });
}

function withoutMarks(text) {
  const lines = text.split("\n");
  const places = fenced(lines);
  const unquoted = lines.map((line, index) => (places[index].isCode ? line : line.replace(quoteMark, "")));
  return unquoted
    .map((line, index) => (places[index].isCode ? line : unpaired(withoutListMark(line, index, unquoted).replace(headingMark, ""))))
    .filter((_line, index) => !places[index].isFence)
    .join("\n");
}

const oneLine = (text) => text.replace(/\s+/g, " ").trim();

const shown = new Map();
const mostKept = 500;

function cut(text, limit) {
  return text.length <= limit ? text : beginningOf(text.slice(0, limit * 2), limit);
}

export const plainText = (text) => oneLine(withoutMarks(text)) || oneLine(text);

function preview(start, limit) {
  return cut(plainText(start), limit);
}

export function plainPreview(text, limit = 120) {
  const start = withCurrentNames(text.slice(0, limit * readPerShown).toWellFormed().replace(/\ufffd$/, ""));
  const key = `${limit} ${start}`;
  if (shown.has(key)) return shown.get(key);
  if (shown.size >= mostKept) shown.clear();
  shown.set(key, preview(start, limit));
  return shown.get(key);
}
