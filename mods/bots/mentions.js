export const everyone = ["everyone", "all"];

const mentionBeforeCursor = /(?:^|[^\w@./-])@([\w-]*)$/;

const fenceMarks = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]) +)*(`{3,}(?!.*`)|~{3,})/;
const codeOrAddress = /\\`|(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|\bhttps?:\/\/[^\s<>]+/g;
const calls = /(?:^|[^\w@./-])@([\w-]+)/g;

export const isQuoted = (line) => /^ {0,3}>/.test(line);

const hidden = (text) => "`".repeat(text.length);

const closes = (line, marks) => line.trim().length >= marks.length && line.trim() === marks[0].repeat(line.trim().length);

function withoutFences(lines) {
  const shown = [];
  while (shown.length < lines.length) {
    const start = shown.length;
    const marks = lines[start].match(fenceMarks)?.[1];
    const end = marks ? lines.findIndex((line, index) => index > start && closes(line, marks)) : -1;
    shown.push(...(end < 0 ? [lines[start]] : lines.slice(start, end + 1).map(hidden)));
  }
  return shown;
}

export const withoutCode = (text) => withoutFences(text.split("\n")).map((line) => line.replace(codeOrAddress, hidden)).join("\n");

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
