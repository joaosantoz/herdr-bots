import { setShared, shared } from "herdr";
import { inShownOrder, shownName } from "./names.js";

const readChoice = () => ({ epic: null, bot: null, ...shared("bots.boardFilter") });

export const chooseEpic = (epic) => setShared("bots.boardFilter", { ...readChoice(), epic });

export const chooseBot = (bot) => setShared("bots.boardFilter", { ...readChoice(), bot });

export const showEverything = () => setShared("bots.boardFilter", { epic: null, bot: null });

export function revealTaskOf(bot) {
  const choice = readChoice();
  setShared("bots.boardFilter", { epic: null, bot: choice.bot === bot ? bot : null });
}

export function filtered(tasks) {
  const { epic: chosen, bot } = readChoice();
  const epics = tasks.filter((task) => task.is_epic);
  const epic = epics.find((candidate) => candidate.id === chosen) ?? null;
  const inEpic = tasks.filter((task) => !task.is_epic && (!epic || task.epic === epic.id));
  const names = [...new Set([...inEpic.map((task) => task.bot), ...(bot ? [bot] : [])])].sort(inShownOrder);
  return { epics, epic, bot, names, tasks: bot ? inEpic.filter((task) => task.bot === bot) : inEpic };
}

export function emptyMessage({ epic, bot }) {
  if (epic && bot) return `No tasks for ${shownName(bot)} in this epic`;
  if (bot) return `No tasks for ${shownName(bot)}`;
  if (epic?.plan) return "The tasks appear here when you approve the plan";
  if (epic) return "This epic has no tasks yet";
  return "No tasks yet";
}
