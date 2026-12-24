import { setShared, shared } from "herdr";
import { interruptBot, isBusy, openTerminalOf, readBot } from "./team.js";
import { shownName } from "./names.js";

const marks = () => shared("bots.stillWorking") ?? {};

export function forgetStop(name) {
  const { [name]: ended, ...others } = marks();
  if (ended) setShared("bots.stillWorking", others);
}

export const markStillWorking = ({ name, address, since, status }, place) => setShared("bots.stillWorking", { ...marks(), [name]: { address, since, status, ...place } });

const isSameWork = (mark, { since, status }) => mark.since === since || status === "blocked" || mark.status === "blocked";

function markOf(bot) {
  const mark = marks()[bot.name];
  return mark && isBusy(bot) && mark.address === bot.address && isSameWork(mark, bot) ? mark : null;
}

export const ignoredStop = (bot) => Boolean(markOf(bot));

export const ignoredStopsIn = (room) => Object.keys(marks()).filter((name) => marks()[name].room === room && ignoredStop(readBot(name)));

export const ignoredStopOfTask = (bot, task) => task.run_state === "stopped" && markOf(bot)?.task === task.id;

export const stopNotice = (name) => `${shownName(name)} didn't stop: it is still working`;

function followStop(bot) {
  const mark = markOf(bot);
  if (!mark) return forgetStop(bot.name);
  if (mark.since !== bot.since) markStillWorking(bot, { room: mark.room, task: mark.task });
}

export const followStops = () => Object.keys(marks()).map(readBot).forEach(followStop);

export function waysToStop(name) {
  const { room, task } = marks()[name] ?? {};
  return [
    { id: "stop-again", label: "Stop again", press: () => interruptBot(readBot(name), () => null, { room, task }) },
    { id: "open-terminal", label: "Open terminal", press: () => openTerminalOf(name) },
  ];
}
