import { accentedLetters } from "./accented-letters.js";
import { knownBots, namesOf } from "./names.js";
import { plainText } from "./plain-text.js";
import { beginningOf } from "./requests.js";

const markRange = "\\u0300-\\u036f";
const marks = new RegExp(`[${markRange}]`, "g");
const excerptLength = 90;
const wordsBefore = 24;
const readAround = 600;
const fences = /^[ \t]*```[^`\n]*$/gm;

const withoutAccents = (text) => text.normalize("NFD").replace(marks, "").normalize("NFC").toLowerCase();

const codeOf = (letter) => letter.codePointAt(0).toString(16);

const bytesOf = (text) => encodeURIComponent(text).replace(/%([0-9A-F]{2})|(.)/g, (_match, code, letter) => `\\x${code ?? codeOf(letter)}`);

const jsonEscaped = (text) => JSON.stringify(text).slice(1, -1);

const accentedFormsOf = (letter) => [...(accentedLetters.find((forms) => forms.startsWith(letter)) ?? "")];

function formsOf(letter) {
  const upper = letter.toUpperCase();
  const cases = [...upper].length === 1 ? [letter, upper] : [letter];
  return [...new Set([...cases, ...accentedFormsOf(letter)])];
}

const lettersOf = (word) => [...word].map(formsOf);

const sqlLetter = (letter) => (letter.length === 1 ? `\\u${codeOf(letter).padStart(4, "0")}` : letter);

export const wordsIn = (text) => [...new Set(withoutAccents(text).split(/\s+/).filter(Boolean))];

export const isSearchable = (words) => words.join("").length >= 2;

function otherMentions(word) {
  const written = word.replace(/^@/, "");
  const folder = knownBots().folders.get(written);
  if (!folder) return [];
  return [...new Set(namesOf(folder).map((name) => `@${name.toLowerCase()}`))].filter((name) => name !== `@${written}`);
}

const anyName = (word, patternOf, end) => [patternOf(word), ...otherMentions(word).map((name) => `${patternOf(name)}${end}`)].join("|");

const byteLetters = (word) => lettersOf(word).map((forms) => `(?:${forms.map((form) => bytesOf(jsonEscaped(form))).join("|")})(?:\\xcc[\\x80-\\xbf]|\\xcd[\\x80-\\xaf])*`).join("");

export const bytePattern = (word) => anyName(word, byteLetters, "(?![\\w-])");

const textLetters = (word) => lettersOf(word).map((forms) => `[${forms.map((form) => `\\u{${codeOf(form)}}`).join("")}][${markRange}]*`).join("");

const textPattern = (word) => anyName(word, textLetters, "(?![\\w-])");

const sqlLetters = (word) => lettersOf(word).map((forms) => `[${forms.map(sqlLetter).join("")}][${markRange}]*`).join("");

const sqlPattern = (word) => anyName(word, sqlLetters, "([^-A-Za-z0-9_]|$)");

export function sqlPatterns(words) {
  const patterns = words.map(sqlPattern);
  return [0, 1, 2].map((index) => patterns[index] ?? patterns[0]);
}

export function matcher(words) {
  const each = words.map((word) => new RegExp(textPattern(word), "u"));
  const any = new RegExp([...words].sort((first, second) => second.length - first.length).map(textPattern).join("|"), "gu");
  const matches = (text) => each.every((pattern) => pattern.test(text));
  const keeps = (plain, text) => each.every((pattern) => !pattern.test(text) || pattern.test(plain));
  return { matches, excerpt: (text) => excerptOf(text, keeps, any) };
}

const wholePairAt = (text, place) => (/[\udc00-\udfff]/.test(text.charAt(place)) ? place - 1 : place);

function around(text, any) {
  const first = Math.max(0, text.search(any));
  const from = wholePairAt(text, Math.max(0, first - readAround));
  const to = wholePairAt(text, first + readAround);
  const isInCode = (text.slice(0, from).match(fences)?.length ?? 0) % 2 === 1;
  return { part: `${isInCode ? "```\n" : ""}${text.slice(from, to)}`, isCutBefore: from > 0, isCutAfter: to < text.length };
}

function excerptOf(text, keeps, any) {
  const { part, isCutBefore, isCutAfter } = around(text, any);
  const spaced = part.replace(/\s+/g, " ").trim();
  const plain = plainText(part);
  const source = keeps(plain, spaced) ? plain : spaced;
  const first = source.search(any);
  const before = source.slice(Math.max(0, first - wordsBefore), first);
  const space = before.indexOf(" ");
  const start = first > wordsBefore ? first - (space < 0 ? 0 : before.length - space - 1) : 0;
  const shown = beginningOf(source.slice(start, start + excerptLength * 2), excerptLength);
  const prefix = start > 0 || isCutBefore ? "…" : "";
  const suffix = start + shown.length < source.length || isCutAfter ? "…" : "";
  const marked = [...shown.matchAll(any)].map((match) => ({ start: match.index + prefix.length, end: match.index + prefix.length + match[0].length }));
  return { text: `${prefix}${shown}${suffix}`, marked };
}
