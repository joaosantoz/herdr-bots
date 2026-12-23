import { randomBytes } from "crypto";
import { readTextFile, writeTextFile } from "herdr";

const birthFile = ".herdr-bot.json";
const pathIn = (folder) => `${folder}/${birthFile}`;

export const saveBirth = (folder) => writeTextFile(pathIn(folder), `${JSON.stringify({ id: randomBytes(16).toString("hex"), created_at: new Date().toISOString() })}\n`, null);

async function savedTime(folder) {
  try {
    return Date.parse(JSON.parse(await readTextFile(pathIn(folder))).created_at);
  } catch {
    return NaN;
  }
}

export async function birthOf(folder) {
  const time = await savedTime(folder);
  return time <= Date.now() ? new Date(time).toISOString() : "";
}

export const since = (birth) => (item) => !item.time || item.time >= birth;
