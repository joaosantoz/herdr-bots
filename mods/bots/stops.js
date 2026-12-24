import { setShared, shared } from "herdr";
import { interruptBot, isBusy, openTerminalOf, readBot } from "./team.js";
import { shownName } from "./names.js";

const marks = () => shared("bots.stillWorking") ?? {};

export function forgetStop(name) {
  const { [name]: ended, ...others } = marks();
  if (ended) setShared("bots.stillWorking", others);
}

export const markStillWorking = ({ name, address, since }, place) => setShared("bots.stillWorking", { ...marks(), [name]: { address, since, ...place } });

function markOf(bot) {
  const mark = marks()[bot.name];
  return mark && isBusy(bot) && mark.address === bot.address && mark.since === bot.since ? mark : null;
}

export const ignoredStop = (bot) => Boolean(markOf(bot));

export const ignoredStopsIn = (room) => Object.keys(marks()).filter((name) => marks()[name].room === room && ignoredStop(readBot(name)));

export const ignoredStopOfTask = (bot, task) => task.run_state === "stopped" && markOf(bot)?.task === task.id;

export const stopNotice = (name) => `${shownName(name)} didn't stop: it is still working`;

export const followStops = () => Object.keys(marks()).filter((name) => !ignoredStop(readBot(name))).forEach(forgetStop);

export function waysToStop(name) {
  const { room, task } = marks()[name] ?? {};
  return [
    { id: "stop-again", label: "Stop again", press: () => interruptBot(readBot(name), () => null, { room, task }) },
    { id: "open-terminal", label: "Open terminal", press: () => openTerminalOf(name) },
  ];
}
