import { exec, home, setShared, shared } from "herdr";
import { query } from "./database.js";
import { botsRoot } from "./team.js";

export const takesFolders = (agent) => agent === "antigravity";

export const extraFolders = (name) => shared("bots.extraFolders")?.[name] ?? [];

const isInside = (path, folder) => `${path}/`.toLowerCase().startsWith(`${folder}/`.toLowerCase());

async function realPlace(path) {
  const result = await exec("sh", ["-c", 'cd -- "$1" 2>/dev/null && pwd -P', "--", path]);
  return result.code === 0 ? result.stdout.replace(/\n$/, "") : null;
}

async function problemWith(place) {
  const [ownHome, root] = await Promise.all([realPlace(home()), realPlace(botsRoot())]);
  if (!ownHome || !root) return "Couldn't read your home folder or the folder of the bots";
  if (!isInside(place, ownHome) || isInside(ownHome, place)) return "Choose a folder inside your home folder, not the home folder itself";
  if (/^(\.|library(\/|$))/i.test(place.slice(ownHome.length + 1))) return "Hidden folders of your home and Library hold passwords and settings. Choose another folder";
  if (isInside(place, root) || isInside(root, place)) return "This would open the folders of the other bots. Choose another folder";
  return null;
}

export async function loadExtraFolders(read = query) {
  const rows = await read`select bot, path from bot_extra_folders order by bot, path`;
  const folders = rows.reduce((found, { bot, path }) => ({ ...found, [bot]: [...(found[bot] ?? []), path] }), {});
  if (JSON.stringify(folders) !== JSON.stringify(shared("bots.extraFolders"))) setShared("bots.extraFolders", folders);
}

export async function addFolder(name, typed) {
  const path = typed.trim().replace(/^~(?=\/|$)/, home());
  if (!path.startsWith("/")) throw new Error("Write the whole path, such as ~/projects/site");
  const place = await realPlace(path);
  if (!place) throw new Error("There is no folder there that the app can open");
  const problem = await problemWith(place);
  if (problem) throw new Error(problem);
  await query`insert or ignore into bot_extra_folders (bot, path) values (${name}, ${place})`;
  await loadExtraFolders();
}

export async function removeFolder(name, path) {
  await query`delete from bot_extra_folders where bot = ${name} and path = ${path}`;
  await loadExtraFolders();
}

// A bot can put a link to another place where the folder was, so each start looks again.
export async function folderOptions(name, agent) {
  if (!takesFolders(agent)) return { folders: [], left: [] };
  const rows = await query`select path from bot_extra_folders where bot = ${name} order by path`;
  const checked = await Promise.all(rows.map(async ({ path }) => ({ path, opens: (await realPlace(path)) === path && !(await problemWith(path)) })));
  return {
    folders: checked.filter(({ opens }) => opens).flatMap(({ path }) => ["--add-dir", path]),
    left: checked.filter(({ opens }) => !opens).map(({ path }) => path),
  };
}
