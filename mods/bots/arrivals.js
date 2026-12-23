import { setShared, shared } from "herdr";
import { sentText } from "./quotes.js";
import { botsRoot } from "./team.js";

const longestDoubt = 90000;
const longestMemory = 24 * 60 * 60 * 1000;

const openedAt = Date.now();

const used = () => shared("bots.usedRecords") ?? {};

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

const isRecordOf = (message, item) => singleSpaced(sentText(item)) === singleSpaced(sentText(message)) && Date.parse(item.time) >= Math.floor(message.sentAt / 1000) * 1000;

export const isFromBefore = (sentAt) => sentAt < openedAt;

export const isOverdue = (since) => Date.now() - Math.max(since, openedAt) > longestDoubt;

function remember(place, records, items) {
  const isShown = (record) => items.some((item) => item.id === record.id);
  const recent = (record) => Date.now() - Date.parse(record.time) < longestMemory || isShown(record);
  const { [place]: before = [], ...others } = used();
  setShared("bots.usedRecords", { ...others, [place]: [...before.filter(recent), ...records.map(({ id, time }) => ({ id, time }))] });
}

export function withoutArrived(target, messages, items) {
  const place = `${botsRoot()} ${target}`;
  const known = new Set((used()[place] ?? []).map((record) => record.id));
  const free = items.filter((item) => item.kind === "mine" && !known.has(item.id));
  const records = [];
  const missing = messages.filter((message) => {
    const record = message.sentAt && free.find((item) => !records.includes(item) && isRecordOf(message, item));
    if (record) records.push(record);
    return !record;
  });
  if (records.length) remember(place, records, items);
  return missing;
}
