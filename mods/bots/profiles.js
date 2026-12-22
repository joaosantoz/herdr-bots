import { setShared, shared } from "herdr";
import { query } from "./database.js";

export const readProfile = (name) => shared("bots.profiles")?.[name] ?? {};

export async function loadProfiles() {
  const rows = await query`select bot, role, description, reports_to, color, body, extra from bot_profiles`;
  const profiles = Object.fromEntries(rows.map(({ bot, ...profile }) => [bot, profile]));
  if (JSON.stringify(profiles) !== JSON.stringify(shared("bots.profiles"))) setShared("bots.profiles", profiles);
}

export async function saveProfile(name, changes) {
  const { role, description, reports_to, color, body, extra } = { ...readProfile(name), ...changes };
  await query`
    insert or replace into bot_profiles (bot, role, description, reports_to, color, body, extra)
    values (${name}, nullif(${role ?? ""}, ''), nullif(${description ?? ""}, ''), nullif(${reports_to ?? ""}, ''), nullif(${color ?? ""}, ''), nullif(${body ?? ""}, ''), nullif(${extra ?? ""}, ''))`;
  await loadProfiles();
}
