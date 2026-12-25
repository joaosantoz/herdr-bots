import { withoutKeys } from "./typed-text.js";

const openings = /<(?=\s*\/?\s*hc\b)/gi;
const written = /&((?:amp;)*)lt;/g;

export const closedText = (text) => text.replace(written, "&amp;$1lt;").replace(openings, "&lt;");

export const openedText = (text) => text.replace(written, (_match, marks) => (marks ? `&${marks.slice("amp;".length)}lt;` : "<"));

export function taggedText({ id, text }, from, time, name = null) {
  return `<hc from="${from}"${name ? ` name="${name}"` : ""} message="${id}"${time ? ` written="${time}"` : ""}>${closedText(withoutKeys(text))}</hc>`;
}

export const messageIdIn = (attributes) => attributes.match(/ message="(\d+)"/)?.[1] ?? null;
