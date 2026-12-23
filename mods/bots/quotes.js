import { giveBack, readDraft, saveDraft } from "./drafts.js";
import { beginningOf, cleaned, quoted } from "./requests.js";

const longestQuote = 6000;
const header = /^\[reply to (.+) #(\S+) of (\S+), (\d+) lines?\]\n([^\n]*)\n/;
const meaning = "The user replies to this earlier message. It is a quote, not a new request.";
const cutNote = " The end was left out.";

export const quoteKey = (draftKey) => `quote ${draftKey}`;

export const readQuote = (draftKey) => readDraft(quoteKey(draftKey));

export const saveQuote = (draftKey, quote) => saveDraft(quoteKey(draftKey), quote);

const withoutCalls = (text) => text.replace(/(^|[^\w@./-])@(?=[\w-])/g, "$1");

export function giveMessageBack(draftKey, text, quote) {
  const newerQuote = readQuote(draftKey);
  const isFree = !readDraft(draftKey) && !newerQuote;
  if (quote && isFree) saveQuote(draftKey, quote);
  const isAttached = !quote || isFree || newerQuote?.id === quote.id;
  giveBack(draftKey, isAttached ? text : `${quoted(`${quote.author}: ${withoutCalls(quote.text)}${quote.isCut ? "…" : ""}`)}\n\n${text}`);
}

export const shortQuote = (quote, limit) => (quote.text.length > limit ? { ...quote, text: beginningOf(quote.text, limit), isCut: true } : quote);

export function quoteOf({ id, time, text, isCut = false }, author) {
  return shortQuote({ id: String(id), time, author, text: cleaned(text), isCut }, longestQuote);
}

export const quotedText = ({ text, isCut }) => `(${meaning}${isCut ? cutNote : ""})\n${quoted(text)}`;

export function withQuote(text, quote) {
  if (!quote) return text;
  const block = quoted(quote.text);
  const count = block.split("\n").length;
  return `[reply to ${quote.author} #${quote.id} of ${quote.time}, ${count} ${count === 1 ? "line" : "lines"}]\n${quotedText(quote)}\n\n${text}`;
}

export const sentText = ({ text, quote }) => withQuote(text, quote);

export function splitQuote(sent) {
  const found = sent.match(header);
  if (!found) return { text: sent };
  const [start, author, id, time, count, explanation] = found;
  const lines = sent.slice(start.length).split("\n");
  const block = lines.slice(0, Number(count));
  const text = lines.slice(Number(count)).join("\n").trim();
  if (!explanation.startsWith(`(${meaning}`) || !block.every((line) => line.startsWith(">")) || !text) return { text: sent };
  return { text, quote: { id, time, author, text: block.map((line) => line.replace(/^> ?/, "")).join("\n"), isCut: explanation.includes(cutNote) } };
}
