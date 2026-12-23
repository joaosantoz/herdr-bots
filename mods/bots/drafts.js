import { setShared, shared } from "herdr";
import { botsRoot } from "./team.js";

const pending = new Map();
const forgotten = new Map();

const placeOf = (key) => `${botsRoot()} ${key}`;
const saved = () => shared("bots.drafts") ?? {};
const isSame = (one, other) => JSON.stringify(one) === JSON.stringify(other);

export function readDraft(key) {
  const place = placeOf(key);
  return pending.has(place) ? pending.get(place) : saved()[place] ?? null;
}

export function keepDraft(key, draft) {
  if (!isSame(readDraft(key), draft)) pending.set(placeOf(key), draft);
}

export function writeDrafts() {
  if (!pending.size) return;
  const drafts = Object.fromEntries(Object.entries({ ...saved(), ...Object.fromEntries(pending) }).filter(([, draft]) => draft !== null));
  pending.clear();
  if (!isSame(drafts, saved())) setShared("bots.drafts", drafts);
}

export function saveDraft(key, draft) {
  keepDraft(key, draft);
  writeDrafts();
}

export const timesForgotten = (key) => forgotten.get(placeOf(key)) ?? 0;

export function forgetDraft(key, kept) {
  forgotten.set(placeOf(key), timesForgotten(key) + 1);
  replaceDraft(key, kept, null);
}

export function replaceDraft(key, old, draft) {
  if (isSame(readDraft(key), old)) saveDraft(key, draft);
}

export function moveDraft(from, to) {
  if (from === to) return;
  const draft = readDraft(from);
  keepDraft(from, null);
  if (to) keepDraft(to, draft);
  writeDrafts();
}

export function giveBack(key, text) {
  const newer = readDraft(key);
  saveDraft(key, newer ? `${text}\n${newer}` : text);
}

export const chatDraft = (name) => `chat ${name}`;
export const roomDraft = (name) => `room ${name}`;
export const noteDraft = (name) => `note ${name}`;
export const profileDraft = (name) => `profile ${name}`;
export const answerDraft = (name) => `answer ${name}`;
