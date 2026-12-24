import { readdir } from "fs/promises";
import { readTextFile, setShared, shared } from "herdr";
import { query } from "./database.js";
import { introductionFrom } from "./description.js";
import { botsRoot } from "./team.js";

export const readProfile = (name) => shared("bots.profiles")?.[name] ?? {};

export function readDescribed(name) {
  const profile = readProfile(name);
  return { ...profile, name, description: profile.description ?? profile.introduction };
}

const keptIntroductions = () => Object.entries(shared("bots.profiles") ?? {}).filter(([, { introduction }]) => introduction).map(([name, { introduction }]) => [name, introduction]);

async function readIntroductions() {
  const entries = await readdir(botsRoot(), { withFileTypes: true }).catch(() => null);
  if (!entries) return keptIntroductions();
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));
  const introductions = await Promise.all(folders.map(async ({ name }) => {
    const instructions = await readTextFile(`${botsRoot()}/${name}/AGENTS.md`).catch(() => null);
    return [name, introductionFrom(instructions ?? "")];
  }));
  return introductions.filter(([, introduction]) => introduction);
}

export async function loadProfiles(read = query) {
  const [rows, introductions] = await Promise.all([read`
    select bot, role, description, reports_to, color, body, extra, category
    from (select bot from bot_profiles union select bot from bot_categories) left join bot_profiles using (bot) left join bot_categories using (bot)`, readIntroductions()]);
  const saved = Object.fromEntries(rows.map(({ bot, ...profile }) => [bot, profile]));
  const introduced = Object.fromEntries(introductions.map(([name, introduction]) => [name, { ...saved[name], introduction }]));
  const profiles = { ...saved, ...introduced };
  if (JSON.stringify(profiles) !== JSON.stringify(shared("bots.profiles"))) setShared("bots.profiles", profiles);
}

export async function saveProfile(name, changes) {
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
