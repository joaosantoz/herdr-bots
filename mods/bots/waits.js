import { setShared, shared } from "herdr";
import { uncheckedOf } from "./known-folders.js";
import { readBot } from "./team.js";
import { continueAnyway, isRestartAllowed, terminalWait } from "./unsent-text.js";
import { shownName } from "./names.js";

const reasons = {
  text: (name) => `Waiting: text not sent in the terminal of ${shownName(name)}`,
  unread: (name) => `Waiting: can't see the text box in the terminal of ${shownName(name)}. A menu may be open there`,
  unopened: (name) => `Waiting: can't check if ${shownName(name)} has work in the background`,
  background: (name) => `Waiting: ${shownName(name)} has work in the background`,
  folder: (name) => `Waiting: can't check the folder of ${shownName(name)}. The app tries again by itself`,
  database: () => "Waiting: can't read the app's database. The app tries again by itself",
};

const roomReasons = {
  text: "Waiting: text not sent in its terminal",
  unread: "Waiting: can't see the text box in its terminal",
  folder: "Waiting: can't check its folder. The app tries again by itself",
  database: reasons.database(),
};

const notices = {
  text: (name) => `${shownName(name)} has text not sent in its terminal`,
  unread: (name) => `Can't see the text box in the terminal of ${shownName(name)}. A menu may be open there`,
};

const waits = () => shared("bots.waits") ?? {};

const isRestarting = (name) => waits()[name] === "terminal";

export function showWait(name, wait) {
  const { [name]: shown = null, ...others } = waits();
  if (shown === wait) return;
  setShared("bots.waits", wait ? { ...others, [name]: wait } : others);
}

export const forgetWaits = () => setShared("bots.waits", {});

const shownWait = (name) => terminalWait(name) ?? (isRestarting(name) ? terminalWait(name, "restart") : null);

export const waitsForText = (name) => Boolean(shownWait(name));

export const roomWaitOf = (name) => roomReasons[uncheckedOf(name) ?? shownWait(name)] ?? null;

export const checkWaitOf = (name) => reasons[uncheckedOf(name)]?.(name) ?? null;

export const terminalNotice = (name) => notices[shownWait(name)]?.(name) ?? null;

export function waitOf(name) {
  const failure = checkWaitOf(name);
  if (failure) return failure;
  const wait = isRestarting(name) || isRestartAllowed(name) ? terminalWait(name, "restart") : terminalWait(name);
  return reasons[wait ?? waits()[name]]?.(name) ?? null;
}

export function wayToContinue(name) {
  const purpose = isRestarting(name) ? "restart" : "send";
  if (terminalWait(name, purpose) !== "unread" || isRestartAllowed(name) || readBot(name).hidesBox) return null;
  return { label: purpose === "restart" ? "Restart and lose any text" : "Continue anyway", press: () => continueAnyway(name, purpose) };
}
