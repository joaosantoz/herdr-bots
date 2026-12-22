const markRange = "\\u0300-\\u036f";
const marks = new RegExp(`[${markRange}]`, "g");
const accentedRanges = [[0xc0, 0x24f], [0x370, 0x52f], [0x1e00, 0x1fff]];
const excerptLength = 90;
const wordsBefore = 24;

const withoutAccents = (text) => text.normalize("NFD").replace(marks, "").normalize("NFC").toLowerCase();

const codeOf = (letter) => letter.codePointAt(0).toString(16);

const bytesOf = (text) => encodeURIComponent(text).replace(/%([0-9A-F]{2})|(.)/g, (_match, code, letter) => `\\x${code ?? codeOf(letter)}`);

const jsonEscaped = (text) => JSON.stringify(text).slice(1, -1);

function accentedLetters() {
  const letters = accentedRanges.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_item, index) => String.fromCodePoint(first + index)));
  return Map.groupBy(letters, withoutAccents);
}

const accented = accentedLetters();

function formsOf(letter) {
  const upper = letter.toUpperCase();
  const cases = [...upper].length === 1 ? [letter, upper] : [letter];
  return [...new Set([...cases, ...(accented.get(letter) ?? [])])];
}

const lettersOf = (word) => [...word].map(formsOf);

const sqlLetter = (letter) => (letter.length === 1 ? `\\u${codeOf(letter).padStart(4, "0")}` : letter);

export const wordsIn = (text) => [...new Set(withoutAccents(text).split(/\s+/).filter(Boolean))];

export const isSearchable = (words) => words.join("").length >= 2;

export const bytePattern = (word) => lettersOf(word).map((forms) => `(?:${forms.map((form) => bytesOf(jsonEscaped(form))).join("|")})(?:\\xcc[\\x80-\\xbf]|\\xcd[\\x80-\\xaf])*`).join("");

const textPattern = (word) => lettersOf(word).map((forms) => `[${forms.map((form) => `\\u{${codeOf(form)}}`).join("")}][${markRange}]*`).join("");

const sqlPattern = (word) => lettersOf(word).map((forms) => `[${forms.map(sqlLetter).join("")}][${markRange}]*`).join("");

export function sqlPatterns(words) {
  const patterns = words.map(sqlPattern);
  return [0, 1, 2].map((index) => patterns[index] ?? patterns[0]);
}

export function matcher(words) {
  const each = words.map((word) => new RegExp(textPattern(word), "u"));
  const any = new RegExp([...words].sort((first, second) => second.length - first.length).map(textPattern).join("|"), "gu");
  const matches = (text) => each.every((pattern) => pattern.test(text));
  return { matches, excerpt: (text) => excerptOf(text, matches, any) };
}

function excerptOf(text, matches, any) {
  const spaced = text.replace(/\s+/g, " ").trim();
  const plain = spaced.replace(/[*`#>]+/g, "").replace(/ +/g, " ").trim();
  const source = matches(plain) ? plain : spaced;
  const first = source.search(any);
  const before = source.slice(Math.max(0, first - wordsBefore), first);
  const start = first > wordsBefore ? first - before.length + before.indexOf(" ") + 1 : 0;
  const shown = source.slice(start).slice(0, excerptLength);
  const prefix = start > 0 ? "…" : "";
  const suffix = start + shown.length < source.length ? "…" : "";
  const marked = [...shown.matchAll(any)].map((match) => ({ start: match.index + prefix.length, end: match.index + prefix.length + match[0].length }));
  return { text: `${prefix}${shown}${suffix}`, marked };
}
