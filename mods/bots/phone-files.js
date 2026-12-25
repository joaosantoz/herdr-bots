import { createHash, randomBytes } from "crypto";
import { exists, readdir } from "fs/promises";
import { appHome, exec, readTextFile, writeTextFile } from "herdr";

const port = 4820;
const pairingTime = 5 * 60 * 1000;
const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const copies = ["state.json", "open.json", "pairing.json", "conversations", "answers"];
const messageFile = /^[0-9a-f-]{36}\.json$/;
const phoneFile = /^[0-9a-f]{16}\.json$/;

const pathOf = (name) => `${appHome()}/bots-phone/${name}`;
const program = () => `${appHome()}/mods/bots/phone/server.pl`;
export const hashOf = (text) => createHash("sha256").update(text).digest("hex");

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readText(name) {
  try {
    return await readTextFile(pathOf(name));
  } catch {
    return null;
  }
}

export const readFile = async (name) => parsed(await readText(name));

async function runOrFail(command, args) {
  const result = await exec(command, args);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout;
}

export const hasFile = (name) => exists(pathOf(name));

export async function saveFile(name, value) {
  const path = pathOf(name);
  if (!(await exists(path))) await runOrFail("sh", ["-c", 'umask 077 && mkdir -p "$(dirname "$1")" && : >> "$1"', "sh", path]);
  await writeTextFile(path, JSON.stringify(value), await readTextFile(path));
}

async function namesIn(folder, pattern) {
  if (!(await exists(pathOf(folder)))) return [];
  return (await readdir(pathOf(folder))).map((entry) => entry.name ?? entry).filter((name) => pattern.test(name));
}

export const conversationFile = (name) => `conversations/${hashOf(name)}.json`;

async function readQueue(folder) {
  const names = await namesIn(folder, messageFile);
  const texts = await Promise.all(names.map((name) => readText(`${folder}/${name}`)));
  return texts.map((text) => ({ ...parsed(text), saved: text })).filter((message) => message.id).sort((first, second) => (first.place ?? first.time) - (second.place ?? second.time));
}

export const readMessages = () => readQueue("messages");

export const readAnswers = () => readQueue("answers");

export async function takeAnswer({ saved, ...answer }) {
  await writeTextFile(pathOf(`answers/${answer.id}.json`), JSON.stringify({ ...answer, state: "taken" }), saved);
}

export const removeAnswer = ({ id }) => runOrFail("rm", ["-f", pathOf(`answers/${id}.json`)]);

export async function changeMessage({ saved, ...message }, changes) {
  const changed = { ...message, ...changes };
  const text = JSON.stringify(changed);
  await writeTextFile(pathOf(`messages/${message.id}.json`), text, saved);
  return { ...changed, saved: text };
}

export const finishMessage = ({ id }) => runOrFail("sh", ["-c", 'umask 077 && mkdir -p "$1/done" && : > "$1/done/$2" && rm -f "$1/messages/$2.json"', "sh", pathOf(""), id]);

export async function abandonMessages(messages) {
  await Promise.allSettled(messages.filter((message) => message.state === "waiting").map((message) => changeMessage(message, { state: "unsent" })));
}

export async function forgetCopies() {
  const found = await Promise.all(copies.map((name) => exists(pathOf(name))));
  if (!found.includes(true)) return;
  await runOrFail("rm", ["-rf", ...copies.map(pathOf)]);
}

export const readSettings = () => readFile("config.json");

export const startServer = () => runOrFail("perl", [program(), pathOf("")]);

export async function turnOn() {
  const network = parsed(await runOrFail("perl", [program(), "--network"]));
  if (!network?.router) return network?.problem ?? "unknown_network";
  const saved = await readSettings();
  await saveFile("config.json", { enabled: true, since: saved?.enabled ? saved.since : Date.now(), port, router: network.router });
  await startServer();
  return null;
}

export async function turnOff() {
  await saveFile("config.json", { ...(await readSettings()), enabled: false });
  await forgetCopies();
  await abandonMessages(await readMessages());
}

export async function newCode() {
  const code = [...randomBytes(8)].map((byte) => letters[byte % letters.length]).join("");
  const salt = randomBytes(16).toString("hex");
  const expires = Date.now() + pairingTime;
  await saveFile("pairing.json", { salt, hash: hashOf(`${salt}${code}`), expires });
  return { text: `${code.slice(0, 4)}-${code.slice(4)}`, expires };
}

export const isPairing = () => hasFile("pairing.json");

export async function readPhones() {
  const names = await namesIn("phones", phoneFile);
  const phones = await Promise.all(names.map((name) => readFile(`phones/${name}`)));
  return phones.filter((phone) => phone?.expires > Date.now()).sort((first, second) => first.paired - second.paired);
}

export const removePhone = ({ id }) => runOrFail("rm", ["-f", pathOf(`phones/${id}.json`)]);
