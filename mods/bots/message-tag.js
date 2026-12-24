const openings = /<(?=\s*\/?\s*hc\b)/gi;
const written = /&((?:amp;)*)lt;/g;

export const closedText = (text) => text.replace(written, "&amp;$1lt;").replace(openings, "&lt;");

export const openedText = (text) => text.replace(written, (_match, marks) => (marks ? `&${marks.slice("amp;".length)}lt;` : "<"));

export function taggedText({ id, text }, from, time) {
  return `<hc from="${from}" message="${id}"${time ? ` written="${time}"` : ""}>${closedText(text)}</hc>`;
}

export const messageIdIn = (attributes) => attributes.match(/ message="(\d+)"/)?.[1] ?? null;
