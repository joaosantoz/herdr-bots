import { randomBytes } from "crypto";
import { exec, readTextFile, writeTextFile } from "herdr";

const birthFile = ".herdr-bot.json";
const pathIn = (folder) => `${folder}/${birthFile}`;

export const saveBirth = (folder, previous = null) => writeTextFile(pathIn(folder), `${JSON.stringify({ id: randomBytes(16).toString("hex"), created_at: new Date().toISOString() })}\n`, previous);

const readText = (folder) => readTextFile(pathIn(folder)).catch(() => null);

export async function undoableBirth(folder) {
  const previous = await readText(folder);
  await saveBirth(folder, previous);
  return async () => (previous === null ? exec("rm", [pathIn(folder)]) : writeTextFile(pathIn(folder), previous, await readText(folder)));
}

export async function birthIdOf(folder) {
  try {
    const { id } = JSON.parse(await readText(folder));
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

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

const timeOf = (time) => new Date(time ?? NaN).getTime();

export const isFrom = (time, start) => timeOf(time) >= timeOf(start);

export const since = (birth) => ({ time }) => !birth || Number.isNaN(timeOf(time)) || isFrom(time, birth);
