import { shownName } from "./names.js";

const longestQuote = 1000;
const visibleCharacter = /[\u{1f1e6}-\u{1f1ff}]{2}|[\s\S](?:[\p{M}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]|\u200d[\s\S])*/gu;
const lineSeparators = /[\n\u2028\u2029]/;
const controlCharacters = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

export const cleaned = (text) => text.replace(/\r\n?/g, "\n").replace(controlCharacters, "").trim();

export const quoted = (text) => text.split(lineSeparators).map((line) => `> ${line}`.trimEnd()).join("\n");

export function beginningOf(text, limit) {
  let length = 0;
  const kept = (text.match(visibleCharacter) ?? []).filter((character) => {
    length += character.length;
    return length <= limit;
  });
  return kept.join("").trimEnd();
}

export const noteRequest = (path, text) => `Save this in ${path}, in one short line:\n\n${quoted(cleaned(text))}`;

export function messageRequest(path, text) {
  const message = cleaned(text);
  if (message.length <= longestQuote) return noteRequest(path, message);
  return `Save this in ${path}, in one short line. It is only the beginning of a longer message:\n\n${quoted(`${beginningOf(message, longestQuote)}…`)}`;
}

export function requestStatus(name, messageState, botStatus) {
  if (messageState === "held") return "Waits for another message, which may not have arrived. Check the conversation";
  if (messageState === "text") return `Waits for text not sent in the terminal of ${shownName(name)}`;
  if (messageState === "stopped") return `Waits: the message that you stopped may be in the text box of ${shownName(name)}`;
  if (messageState === "unread") return `Waits: can't see the text box in the terminal of ${shownName(name)}. A menu may be open there`;
  if (messageState === "folder") return `Waits: can't check the folder of ${shownName(name)}. The app tries again by itself`;
  if (messageState === "database") return "Waits: can't read the app's database. The app tries again by itself";
  if (messageState === "waiting") return `Will be sent when ${shownName(name)} is ready`;
  if (messageState === "sending") return `Sending to ${shownName(name)}`;
  if (messageState === "checking") return "Checking if it arrived before Herdr closed";
  if (messageState === "failed") return "May not have arrived. Check the conversation";
  if (botStatus === "working") return `Sent. ${shownName(name)} is working on it`;
  if (botStatus === "blocked") return `Sent. ${shownName(name)} needs you`;
  return `Sent to ${shownName(name)}`;
}
