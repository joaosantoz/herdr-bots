import { setShared, shared } from "herdr";
import { query } from "./database.js";
import { isUnknown, unknownBots } from "./known-folders.js";

const longestName = 32;
const wordName = /^[a-z0-9][a-z0-9-]*$/i;
const reservedNames = ["everyone", "all", "user", "you", "bot-resources", "herdr-bots"];

const names = () => shared("bots.names") ?? {};
const oldNames = () => shared("bots.oldNames") ?? {};
const isEqual = (first, second) => first.toLowerCase() === second.toLowerCase();

export const givenName = (folder) => (Object.hasOwn(names(), folder) && !isUnknown(folder) ? names()[folder] : null);

export const shownName = (folder) => givenName(folder) ?? folder;

export const nameWithFolder = (folder) => (givenName(folder) ? `${givenName(folder)} (folder ${folder})` : folder);

export const inShownOrder = (first, second) => shownName(first).localeCompare(shownName(second));

export function namesOf(folder) {
  const old = Object.hasOwn(oldNames(), folder) && !isUnknown(folder) ? oldNames()[folder] : [];
  return [folder, givenName(folder), ...old].filter(Boolean);
}

let known = { version: "", folders: new Map() };

export function knownBots() {
  const folders = Object.keys(shared("bots.agents") ?? {});
  const version = JSON.stringify([folders, names(), oldNames(), unknownBots()]);
  if (known.version !== version) known = { version, folders: new Map(folders.flatMap((folder) => namesOf(folder).map((name) => [name.toLowerCase(), folder]))) };
  return known;
}

function keep(key, value) {
  if (JSON.stringify(value) !== JSON.stringify(shared(key) ?? {})) setShared(key, value);
}

export function keepNames(rows, folders) {
  const isTaken = (bot, name) => folders.some((folder) => folder !== bot && isEqual(folder, name));
  const free = rows.map(({ bot, name, old_names }) => ({ bot, name: name && !isTaken(bot, name) ? name : null, old: JSON.parse(old_names ?? "[]").filter((old) => !isTaken(bot, old)) }));
  keep("bots.names", Object.fromEntries(free.filter(({ name }) => name).map(({ bot, name }) => [bot, name])));
  keep("bots.oldNames", Object.fromEntries(free.filter(({ old }) => old.length).map(({ bot, old }) => [bot, old])));
}

export async function isUsedName(name) {
  const used = await query`select 1 from bot_names where name = ${name}`;
  return used.length > 0;
}

export function problemWithName(bot, name, folders) {
  if (name.length > longestName) return `Use up to ${longestName} characters`;
  if (!wordName.test(name)) return "Use one word, with letters without accents, numbers and hyphens";
  if (isEqual(name, bot)) return null;
  if (reservedNames.includes(name.toLowerCase())) return `The app keeps the name ${name} for itself`;
  return folders.some((folder) => isEqual(folder, name)) ? `There is already a bot in the folder ${name}` : null;
}

export async function writeName(bot, name) {
  const [saved] = await query`
    begin immediate;
    create temp table wanted as select ${name} as name where not exists (select 1 from bot_names where name = ${name} and (bot <> ${bot} or state = 'left'))
      and not exists (select 1 from bot_folders where bot = ${name} collate nocase and bot not in ('', ${bot}));
    update bot_names set state = 'old' where bot = ${bot} and state = 'current' and exists (select 1 from wanted);
    insert into bot_names (name, bot, state) select name, ${bot}, 'current' from wanted where name <> ''
      on conflict (name) do update set name = excluded.name, state = 'current';
    commit;
    select count(*) as count from wanted;`;
  if (!saved.count) throw new Error(`The name ${name} was already used by another bot`);
}
