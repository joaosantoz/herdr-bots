import { setShared, shared } from "herdr";
import { readDraft } from "./draft.js";

const timeToRepeat = 1000;
const timeToLookAgain = 5000;
const timeToForget = 8000;
const looksToShow = 2;

const terminals = () => shared("bots.texts") ?? {};

const mayHaveText = (seen) => Boolean(seen) && seen.hasText !== false;

const isFresh = (seen) => Date.now() < (seen.until ?? 0);

const allows = (trust, purpose) => trust === "restart" || trust === purpose;

export const isHeldByText = (name) => Date.now() < (terminals()[name]?.nextLook ?? 0);

function keep(name, seen) {
  const { [name]: previous, ...others } = terminals();
  if (!seen && !previous) return;
  setShared("bots.texts", seen ? { ...others, [name]: { ...seen, until: Date.now() + timeToForget } } : others);
}

function keepUnknown({ name, address }, previous) {
  const { looks, since } = previous?.looks && isFresh(previous) ? previous : { looks: 0, since: Date.now() };
  const isShown = looks + 1 >= looksToShow;
  keep(name, { address, hasText: mayHaveText(previous), looks: looks + 1, since, nextLook: Date.now() + (isShown ? timeToLookAgain : timeToRepeat) });
}

function recordReading(bot, draft, purpose) {
  const last = terminals()[bot.name];
  const previous = last?.address === bot.address ? last : null;
  if (draft === "none") keep(bot.name, null);
  if (draft === "text") keep(bot.name, { address: bot.address, hasText: true, looks: 0, nextLook: Date.now() + timeToLookAgain });
  if (draft !== "unknown") return draft === "none";
  if (previous?.trust && allows(previous.trust, purpose)) return true;
  keepUnknown(bot, previous);
  return false;
}

export const isClear = async (bot, purpose) => recordReading(bot, await readDraft(bot), purpose);

export const canSendTo = async (bot) => !isHeldByText(bot.name) && isClear(bot, "send");

export function terminalWait(name) {
  const seen = terminals()[name];
  if (!seen || seen.trust || !isFresh(seen)) return null;
  if (mayHaveText(seen)) return "text";
  return seen.looks >= looksToShow ? "unread" : null;
}

export function continueAnyway(name, purpose) {
  if (terminalWait(name) !== "unread") return;
  keep(name, { address: terminals()[name].address, hasText: false, trust: purpose, nextLook: 0 });
}

export function endRestartAnyway(name) {
  if (terminals()[name]?.trust === "restart") keep(name, null);
}

export const unreadTerminals = () => Object.entries(terminals()).filter(([name]) => terminalWait(name) === "unread").map(([name, { since }]) => ({ name, since }));
