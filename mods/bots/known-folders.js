import { exec, setShared, shared } from "herdr";
import { birthIdOf } from "./birth.js";
import { query } from "./database.js";
import { HeldNames } from "./held-names.js";
import { botsRoot } from "./team.js";

const readPlaces = String.raw`
  my ($shared) = stat shift;
  for (@ARGV) {
    my ($disk, $number) = stat $_;
    exit 1 if defined $disk && !defined $shared;
    print defined $disk ? ($disk == $shared ? "shared" : $disk) . " $number\n" : "\n";
  }`;

const firstReading = "";

const longestCreation = 30000;

const timeToShow = 8000;
const timeToRenew = 5000;

const creating = new HeldNames(longestCreation);

const versions = new Map();

const versionOf = (name) => versions.get(name) ?? 0;

const renew = (name) => versions.set(name, versionOf(name) + 1);

const folderOf = (name) => `${botsRoot()}/${name}`;

export const unknownBots = () => shared("bots.unknown") ?? {};

export const isUnknown = (name) => Object.hasOwn(unknownBots(), name);

const unchecked = () => shared("bots.unchecked") ?? {};

const timeLeft = (failure) => Math.max(0, (failure?.until ?? 0) - Date.now());

export function uncheckedOf(name) {
  const failure = unchecked()[name];
  const left = timeLeft(failure);
  return left > 0 && left <= timeToShow ? failure.what : null;
}

function showUnchecked(name, what) {
  const { [name]: previous, ...others } = unchecked();
  if (!what && !previous) return;
  if (what && uncheckedOf(name) === what && timeLeft(previous) > timeToRenew) return;
  setShared("bots.unchecked", what ? { ...others, [name]: { what, until: Date.now() + timeToShow } } : others);
}

function failedCheck(saved, places) {
  if (!saved) return "database";
  return places ? null : "folder";
}

function showUnknown(unknown) {
  if (JSON.stringify(unknown) !== JSON.stringify(unknownBots())) setShared("bots.unknown", unknown);
}

function markUnknown(name) {
  if (isUnknown(name)) return;
  renew(name);
  showUnknown({ ...unknownBots(), [name]: Date.now() });
}

async function placesOf(folders) {
  if (!folders.length) return [];
  const { code, stdout } = await exec("perl", ["-e", readPlaces, botsRoot(), ...folders]).catch(() => ({ code: 1 }));
  return code === 0 ? stdout.split("\n") : null;
}

export async function identityOf(folder) {
  const places = await placesOf([folder]);
  return places?.[0].split(" ")[1] ?? null;
}

export async function readFolder(name) {
  const [places, birth] = await Promise.all([placesOf([folderOf(name)]), birthIdOf(folderOf(name))]);
  if (!places) throw new Error(`Couldn't read the folder of ${name}`);
  return { place: places[0] || null, birth };
}

async function readFound(names) {
  const folders = names.map(folderOf);
  const [places, births] = await Promise.all([placesOf(folders), Promise.all(folders.map(birthIdOf))]);
  return names.map((name, index) => ({ name, place: places?.[index], birth: births[index] })).filter(({ place }) => place);
}

const readSaved = async () => new Map((await query`select bot, place, birth from bot_folders`).map((row) => [row.bot, row]));

const isSame = (saved, { place, birth }) => !saved || saved.place === place || Boolean(birth && saved.birth === birth);

export const isSameFolder = (saved, folder) => Boolean(folder.place) && isSame(saved, folder);

const isSaved = (saved, { place, birth }) => saved?.place === place && saved.birth === birth;

const keepSame = (found) => query`
  insert into bot_folders (bot, place, birth) select json_extract(value, '$.name'), json_extract(value, '$.place'), json_extract(value, '$.birth') from json_each(${JSON.stringify(found)}) where true
    on conflict (bot) do update set place = excluded.place, birth = excluded.birth where bot_folders.place = excluded.place or bot_folders.birth = excluded.birth`;

const keepAnswered = (found) => query`
  insert or replace into bot_folders (bot, place, birth) select json_extract(value, '$.name'), json_extract(value, '$.place'), json_extract(value, '$.birth') from json_each(${JSON.stringify(found)})`;

const keepMissing = (names) => query`
  insert or ignore into bot_folders (bot, place)
    select bot, '' from (select name as bot from bots union select bot from bot_profiles union select bot from bot_categories union select bot from bot_models
      union select bot from bot_conversations union select bot from room_members union select ${firstReading})
    where bot not in (select value from json_each(${JSON.stringify(names)}))`;

export async function checkFolders(names) {
  const before = new Map(names.map((name) => [name, versionOf(name)]));
  const isCurrent = (name) => !creating.has(name) && versionOf(name) === before.get(name);
  const [saved, found] = await Promise.all([readSaved(), readFound(names)]);
  const settled = found.filter(({ name }) => isCurrent(name));
  const same = settled.filter((folder) => isSame(saved.get(folder.name), folder));
  const changed = same.filter((folder) => !isSaved(saved.get(folder.name), folder));
  if (changed.length) await keepSame(changed);
  if (!saved.has(firstReading) && found.length) await keepMissing(names);
  const different = settled.filter((folder) => !same.includes(folder)).map(({ name }) => name);
  const wasRead = (name) => found.some((folder) => folder.name === name);
  const unknown = names.filter((name) => (isCurrent(name) ? different.includes(name) || (isUnknown(name) && !wasRead(name)) : isUnknown(name)));
  showUnknown(Object.fromEntries(unknown.map((name) => [name, unknownBots()[name] ?? Date.now()])));
}

export async function isRecognized(name) {
  if (creating.has(name)) return true;
  const before = versionOf(name);
  const [saved, places, birth] = await Promise.all([readSaved().catch(() => null), placesOf([folderOf(name)]), birthIdOf(folderOf(name))]);
  if (versionOf(name) !== before) return isRecognized(name);
  showUnchecked(name, failedCheck(saved, places));
  if (!saved || !places) return false;
  if (!places[0]) return !isUnknown(name);
  if (isSame(saved.get(name), { place: places[0], birth })) return true;
  markUnknown(name);
  return false;
}

export async function refuseUnknown(name) {
  if (!(await isRecognized(name))) throw new Error(isUnknown(name) ? "Say first if it is the same bot or a new one" : "Couldn't check its folder");
}

export async function acceptFolders(names) {
  const found = await readFound(names);
  const missing = names.filter((name) => !found.some((folder) => folder.name === name));
  if (missing.length) throw new Error(`Couldn't read the folder of ${missing.join(", ")}`);
  await keepAnswered(found);
  names.forEach(renew);
  showUnknown(Object.fromEntries(Object.entries(unknownBots()).filter(([name]) => !names.includes(name))));
}

export const hasCutCreation = () => creating.takeExpired().length > 0;

export async function whileCreating(name, work) {
  const release = creating.hold([name]);
  try {
    return await work();
  } finally {
    release();
  }
}
