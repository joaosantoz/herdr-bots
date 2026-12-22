export const everyone = ["everyone", "all"];

const mentionBeforeCursor = /(?:^|[^\w@./-])@([\w-]*)$/;

export function activeMention(text, cursor) {
  const match = text.slice(0, cursor).match(mentionBeforeCursor);
  if (!match) return null;
  return { start: cursor - match[1].length - 1, query: match[1].toLowerCase() };
}

export function mentionOptions(query, members) {
  const mentionable = members.filter((name) => /^[\w-]+$/.test(name)).map((name) => ({ name, wholeRoom: false }));
  const wholeRoom = everyone.filter((name) => !members.includes(name)).slice(0, 1).map((name) => ({ name, wholeRoom: true }));
  return [...mentionable, ...wholeRoom].filter((option) => option.name.toLowerCase().startsWith(query));
}

export function highlightedIndex(options, query, chosen) {
  const chosenIndex = options.findIndex((option) => option.name === chosen);
  if (chosenIndex >= 0) return chosenIndex;
  return Math.max(0, options.findIndex((option) => option.name.toLowerCase() === query));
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
