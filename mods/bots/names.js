import { setShared, shared } from "herdr";
import { query } from "./database.js";

const names = () => shared("bots.names") ?? {};

export const shownName = (folder) => (Object.hasOwn(names(), folder) ? names()[folder] : folder);

export const inShownOrder = (first, second) => shownName(first).localeCompare(shownName(second));

export function keepNames(rows, folders) {
  const taken = new Set(folders.map((folder) => folder.toLowerCase()));
  const kept = Object.fromEntries(rows.filter(({ name }) => name && !taken.has(name.toLowerCase())).map(({ bot, name }) => [bot, name]));
  if (JSON.stringify(kept) !== JSON.stringify(names())) setShared("bots.names", kept);
}

export async function isUsedName(name) {
  const used = await query`select 1 from bot_names where name = ${name}`;
  return used.length > 0;
}
