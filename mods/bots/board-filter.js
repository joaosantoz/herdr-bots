import { setShared, shared } from "herdr";
import { cardFields, marksOf } from "./card-fields.js";
import { inShownOrder, shownName } from "./names.js";

const noFields = Object.fromEntries(cardFields.map(({ field }) => [field, null]));

const readChoice = () => ({ epic: null, bot: null, ...noFields, ...shared("bots.boardFilter") });

const choose = (choice) => setShared("bots.boardFilter", { ...readChoice(), ...choice });

export const chooseEpic = (epic) => choose({ epic });

export const chooseBot = (bot) => choose({ bot });

export const chooseValue = (field, value) => choose({ [field]: value });

export const showEverything = () => choose({ epic: null, bot: null, ...noFields });

export function revealTask(task) {
  const choice = readChoice();
  const kept = ["bot", ...Object.keys(noFields)].map((field) => [field, choice[field] === task[field] ? choice[field] : null]);
  choose({ epic: null, ...Object.fromEntries(kept) });
}

export function filtered(tasks) {
  const { epic: chosen, bot, ...choice } = readChoice();
  const fields = Object.fromEntries(Object.keys(noFields).map((field) => [field, choice[field]]));
  const epics = tasks.filter((task) => task.is_epic);
  const epic = epics.find((candidate) => candidate.id === chosen) ?? null;
  const inEpic = tasks.filter((task) => !task.is_epic && (!epic || task.epic === epic.id));
  const names = [...new Set([...inEpic.map((task) => task.bot), ...(bot ? [bot] : [])])].sort(inShownOrder);
  const values = Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, [...new Set([...inEpic.map((task) => task[field]), value])].filter(Boolean)]));
  const isShown = (task) => (!bot || task.bot === bot) && Object.entries(fields).every(([field, value]) => !value || task[field] === value);
  return { epics, epic, bot, names, fields, values, hasFields: Object.values(fields).some(Boolean), tasks: inEpic.filter(isShown) };
}

export function emptyMessage({ epic, bot, fields, hasFields }) {
  const place = epic ? " in this epic" : "";
  if (hasFields) return `No ${marksOf(fields).join(" · ")} tasks${bot ? ` for ${shownName(bot)}` : ""}${place}`;
  if (bot) return `No tasks for ${shownName(bot)}${place}`;
  if (epic?.plan) return "The tasks appear here when you approve the plan";
  if (epic) return "This epic has no tasks yet";
  return "No tasks yet";
}
