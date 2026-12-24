import { setShared, shared } from "herdr";
import { allowAsked, outlivesNotice } from "./devin-process.js";
import { uncheckedOf } from "./known-folders.js";
import { isBusy, readBot } from "./team.js";
import { continueAnyway, isRestartAllowed, releaseStopped, terminalWait } from "./unsent-text.js";
import { shownName } from "./names.js";

const reasons = {
  text: (name) => `Waiting: text not sent in the terminal of ${shownName(name)}`,
  unread: (name) => `Waiting: can't see the text box in the terminal of ${shownName(name)}. A menu may be open there`,
  stopped: (name) => `Waiting: the message that you stopped may be in the text box of ${shownName(name)}`,
  unopened: (name) => `Waiting: can't check if ${shownName(name)} has work in the background`,
  background: (name) => `Waiting: ${shownName(name)} has work in the background`,
  process: (name) => `Waiting: ${outlivesNotice(name)}`,
  folder: (name) => `Waiting: can't check the folder of ${shownName(name)}. The app tries again by itself`,
  database: () => "Waiting: can't read the app's database. The app tries again by itself",
};

const roomReasons = {
  text: "Waiting: text not sent in its terminal",
  unread: "Waiting: can't see the text box in its terminal",
  stopped: "Waiting: the message that you stopped may be in its text box",
  process: "Waiting: its Devin may go on working after a restart",
  folder: "Waiting: can't check its folder. The app tries again by itself",
  database: reasons.database(),
};

const notices = {
  text: (name) => `${shownName(name)} has text not sent in its terminal`,
  unread: (name) => `Can't see the text box in the terminal of ${shownName(name)}. A menu may be open there`,
  stopped: (name) => `The message that you stopped may be in the text box of ${shownName(name)}, and the app can't see that box. Erase it there. The next messages wait until you say that the box is clean`,
  process: outlivesNotice,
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

const waitsForProcess = (name) => waits()[name] === "process" && !terminalWait(name);

const waitForUser = (name) => shownWait(name) ?? (waitsForProcess(name) ? "process" : null);

export const waitsForUser = (name) => Boolean(waitForUser(name));

export const waitsForText = (name) => Boolean(shownWait(name));

export const roomWaitOf = (name) => roomReasons[uncheckedOf(name) ?? waitForUser(name)] ?? null;

export const checkWaitOf = (name) => reasons[uncheckedOf(name)]?.(name) ?? null;

export const terminalNotice = (name) => notices[waitForUser(name)]?.(name) ?? null;

export function waitOf(name) {
  const failure = checkWaitOf(name);
  if (failure) return failure;
  const wait = isRestarting(name) || isRestartAllowed(name) ? terminalWait(name, "restart") : terminalWait(name);
  return reasons[wait ?? waits()[name]]?.(name) ?? null;
}

function sayBoxIsClean(name) {
  if (!isBusy(readBot(name))) releaseStopped(name);
}

export function wayToContinue(name) {
  if (terminalWait(name) === "stopped") return isBusy(readBot(name)) ? null : { label: "The box is clean", press: () => sayBoxIsClean(name) };
  if (waitsForProcess(name)) return { label: "Restart anyway", press: () => allowAsked(readBot(name)) };
  const purpose = isRestarting(name) ? "restart" : "send";
  if (terminalWait(name, purpose) !== "unread" || isRestartAllowed(name) || readBot(name).hidesBox) return null;
  return { label: purpose === "restart" ? "Restart and lose any text" : "Continue anyway", press: () => continueAnyway(name, purpose) };
}
