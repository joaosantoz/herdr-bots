import { readdir } from "fs/promises";
import { readTextFile, setShared, shared } from "herdr";
import { query } from "./database.js";
import { introductionFrom } from "./description.js";
import { drawnProfiles } from "./drawing.js";
import { givenName, keepNames, problemWithName, writeName } from "./names.js";
import { refuseUnknown } from "./known-folders.js";
import { botsRoot } from "./team.js";

export const readProfile = (name) => shared("bots.profiles")?.[name] ?? {};

export const drawnProfile = (name) => drawnProfiles()[name] ?? {};

export function readDescribed(name) {
  const profile = readProfile(name);
  return { ...profile, name, description: profile.description ?? profile.introduction };
}

const keptIntroductions = () => Object.entries(shared("bots.profiles") ?? {}).filter(([, { introduction }]) => introduction).map(([name, { introduction }]) => [name, introduction]);

async function readFolders() {
  const entries = await readdir(botsRoot(), { withFileTypes: true }).catch(() => null);
  return entries && entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map(({ name }) => name);
}

async function readIntroductions(folders) {
  if (!folders) return keptIntroductions();
  const introductions = await Promise.all(folders.map(async (name) => {
    const instructions = await readTextFile(`${botsRoot()}/${name}/AGENTS.md`).catch(() => null);
    return [name, introductionFrom(instructions ?? "")];
  }));
  return introductions.filter(([, introduction]) => introduction);
}

export async function loadProfiles(read = query) {
  const reading = readFolders();
  const [rows, folders, introductions] = await Promise.all([read`
    select bot, role, description, reports_to, color, body, extra, category, name, old_names
    from (select bot from bot_profiles union select bot from bot_categories union select bot from bot_names where state <> 'left')
      left join bot_profiles using (bot) left join bot_categories using (bot) left join (select bot, max(iif(state = 'current', name, null)) as name, json_group_array(name) filter (where state = 'old') as old_names
        from bot_names where state <> 'left' group by bot) using (bot)`, reading, reading.then(readIntroductions)]);
  if (folders) keepNames(rows, folders);
  const saved = Object.fromEntries(rows.map(({ bot, name: _name, old_names: _old, ...profile }) => [bot, profile]));
  const introduced = Object.fromEntries(introductions.map(([name, introduction]) => [name, { ...saved[name], introduction }]));
  const profiles = { ...saved, ...introduced };
  if (JSON.stringify(profiles) !== JSON.stringify(shared("bots.profiles"))) setShared("bots.profiles", profiles);
}

export async function saveProfile(name, changes) {
  await loadProfiles();
  const { role, description, reports_to, color, body, extra } = { ...readProfile(name), ...changes };
  await query`
    begin immediate;
    insert or replace into bot_profiles (bot, role, description, reports_to, color, body, extra)
    values (${name}, nullif(${role ?? ""}, ''), nullif(${description ?? ""}, ''), nullif(${reports_to ?? ""}, ''), nullif(${color ?? ""}, ''), nullif(${body ?? ""}, ''), nullif(${extra ?? ""}, ''));
    delete from bot_categories where bot = ${name} and ${String("category" in changes)} = 'true';
    insert into bot_categories (bot, category) select ${name}, ${changes.category ?? ""} where ${changes.category ?? ""} <> '';
    commit;`;
  await loadProfiles();
}

export async function saveName(bot, wanted) {
  const name = wanted === bot ? "" : wanted;
  if (name === (givenName(bot) ?? "")) return;
  await refuseUnknown(bot);
  const folders = await readFolders();
  if (!folders) throw new Error("Couldn't read the folder of the bots");
  const problem = name && problemWithName(bot, name, folders.filter((folder) => folder !== bot));
  if (problem) throw new Error(problem);
  await writeName(bot, name);
  await loadProfiles();
}
