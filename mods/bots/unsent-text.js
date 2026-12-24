import { setShared, shared } from "herdr";
import { isFromBefore } from "./arrivals.js";
import { closingOf } from "./closings.js";
import { readDraft } from "./draft.js";
import { isRecognized } from "./known-folders.js";

const timeToRepeat = 1000;
const timeToLookAgain = 5000;
const timeToRefresh = 3000;
const timeToForget = 30000;
const timeToSend = 30000;
const looksToShow = 2;

const terminals = () => shared("bots.texts") ?? {};

const mayHaveText = (seen) => Boolean(seen) && seen.hasText !== false;

const isWithin = (end, longest) => Date.now() < end && end - Date.now() <= longest;

const isFresh = (seen) => isWithin(seen.until ?? 0, timeToForget);

const isInTime = (purpose, allowedAt) => purpose === "restart" || isWithin(allowedAt + timeToSend, timeToSend);

const allows = (seen, purpose) => Boolean(seen?.allowed?.[purpose]) && isFresh(seen) && !isFromBefore(seen.allowed[purpose]) && isInTime(purpose, seen.allowed[purpose]);

export const isRestartAllowed = (name) => allows(terminals()[name], "restart");

const stoppedBoxes = () => shared("bots.stoppedBoxes") ?? {};

export const mayHoldStopped = (name) => Object.hasOwn(stoppedBoxes(), name);

export const holdStopped = ({ name, address }) => setShared("bots.stoppedBoxes", { ...stoppedBoxes(), [name]: address });

export function releaseStopped(name) {
  if (!mayHoldStopped(name)) return;
  const { [name]: _address, ...others } = stoppedBoxes();
  setShared("bots.stoppedBoxes", others);
}

export function forgetOldBoxes(bots) {
  bots.filter(({ name, address }) => address && mayHoldStopped(name) && stoppedBoxes()[name] !== address).forEach(({ name }) => releaseStopped(name));
}

export function isHeldByText(name) {
  if (mayHoldStopped(name)) return true;
  const seen = terminals()[name];
  if (allows(seen, "send")) return false;
  return allows(seen, "restart") || isWithin(seen?.nextLook ?? 0, timeToLookAgain);
}

function keep(name, seen) {
  const { [name]: previous, ...others } = terminals();
  if (!seen && !previous) return;
  setShared("bots.texts", seen ? { ...others, [name]: { ...seen, until: Date.now() + timeToForget } } : others);
}

function keepUnknown({ name, address }, previous) {
  const { looks, since, allowed } = previous?.looks && isFresh(previous) ? previous : { looks: 0, since: Date.now() };
  const isShown = looks + 1 >= looksToShow;
  keep(name, { address, hasText: mayHaveText(previous), looks: looks + 1, since, allowed, nextLook: Date.now() + (isShown ? timeToLookAgain : timeToRepeat) });
}

function recordReading(bot, draft, purpose) {
  const last = terminals()[bot.name];
  const previous = last?.address === bot.address ? last : null;
  if (draft === "none") keep(bot.name, null);
  if (draft === "text") keep(bot.name, { address: bot.address, hasText: true, looks: 0, nextLook: Date.now() + timeToLookAgain });
  if (draft !== "unknown") return draft === "none";
  const isAllowed = allows(previous, purpose);
  keepUnknown(bot, previous);
  return isAllowed;
}

export const isClear = async (bot, purpose) => recordReading(bot, await readDraft(bot), purpose);

const isClosing = (bot) => Boolean(bot.address) && closingOf(bot.name)?.address === bot.address;

export const canSendTo = async (bot) => !isClosing(bot) && !isHeldByText(bot.name) && (await isRecognized(bot.name)) && (await isClear(bot, "send")) && !mayHoldStopped(bot.name);

const isUnread = (seen, purpose) => isFresh(seen) && !mayHaveText(seen) && seen.looks >= looksToShow && !allows(seen, purpose);

export function terminalWait(name, purpose = "send") {
  if (purpose === "send" && mayHoldStopped(name)) return "stopped";
  const seen = terminals()[name];
  if (!seen || Date.now() >= seen.nextLook + timeToRefresh) return null;
  if (mayHaveText(seen)) return "text";
  return isUnread(seen, purpose) ? "unread" : null;
}

export function continueAnyway(name, purpose) {
  if (terminalWait(name, purpose) !== "unread" || isRestartAllowed(name)) return;
  keep(name, { ...terminals()[name], allowed: { [purpose]: Date.now() }, nextLook: 0 });
}

export function endRestartAnyway(name) {
  const seen = terminals()[name];
  if (seen?.allowed?.restart) keep(name, { ...seen, allowed: { ...seen.allowed, restart: 0 } });
}

export function forgetClosedTerminal(name, address) {
  if (terminals()[name]?.address !== address) keep(name, null);
}

export const unreadTerminals = () => Object.entries(terminals()).filter(([, seen]) => isUnread(seen, "send")).map(([name, { since, nextLook }]) => ({ name, since, lookedAt: nextLook - timeToLookAgain }));
