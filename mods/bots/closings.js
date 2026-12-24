import { exec, hc, notify, setShared, shared } from "herdr";
import { isSameFolder, readFolder } from "./known-folders.js";

const timeToClose = 5000;
const longestWait = 20000;
const pause = 0.2;
const mark = "herdr-bots.closing";

const reasons = {
  late: "Its terminal closed during a restart that Herdr didn't finish. Press Start to turn it on",
  gone: "Its terminal disappeared during a restart. Press Start to turn it on",
  replaced: "Its folder was deleted, renamed or replaced during a restart. Press Start to turn it on",
};

const closings = () => shared("bots.closings") ?? {};

export const cutClosings = () => Object.entries(closings());

export const closingOf = (name) => closings()[name] ?? null;

export function forgetClosing(name) {
  if (!closingOf(name)) return;
  const { [name]: _ended, ...others } = closings();
  setShared("bots.closings", others);
}

const setMark = (address, id) => hc(["label", "--json", address, `${mark}=${id}`]);

const removeMark = (address) => setMark(address, "").catch(() => null);

async function readTerminal(address) {
  const { code, stdout, stderr } = await hc(["get", "--json", "--", address]);
  if (code === 0) return JSON.parse(stdout);
  if (`${stdout}${stderr}`.includes("not_found")) return null;
  throw new Error(stderr.trim());
}

async function stop(address, { id, time }) {
  const marked = await setMark(address, id);
  if (marked.code !== 0) return marked.stderr.trim();
  const stopped = await hc(["kill", "--json", "--", address]);
  if (stopped.code === 0) return JSON.parse(stopped.stdout).finished_ms < time ? "The terminal closed before the restart" : null;
  const terminal = await readTerminal(address);
  return terminal && terminal.state !== "finished" ? stopped.stderr.trim() : null;
}

export async function closeTerminal(bot, more = {}) {
  const id = `${Date.now()}-${bot.address}`;
  const folder = await readFolder(bot.name);
  if (!folder.place) return `The folder of ${bot.name} is missing`;
  const closing = { id, address: bot.address, label: `herdr-bots.start=${id}`, time: Date.now(), ...folder, ...more };
  setShared("bots.closings", { ...closings(), [bot.name]: closing });
  const problem = await stop(bot.address, closing).catch((error) => error.message);
  if (problem === null) return null;
  forgetClosing(bot.name);
  await removeMark(bot.address);
  return problem;
}

export async function fateOf(name, closing) {
  if (Math.abs(Date.now() - closing.time) < timeToClose) return "closing";
  if (!isSameFolder(closing, await readFolder(name))) return "replaced";
  const terminal = await readTerminal(closing.address);
  if (terminal?.name !== name) return "gone";
  const isMarked = terminal.labels?.[mark] === closing.id;
  if (terminal.state === "live") {
    if (isMarked) await removeMark(closing.address);
    return "open";
  }
  if (!isMarked || terminal.finished_ms < closing.time) return "closed by the user";
  return terminal.finished_ms - closing.time < timeToClose ? "closed" : "late";
}

export function explainFate(name, fate) {
  if (reasons[fate]) notify({ title: `${name} is off`, body: reasons[fate], level: "error" });
}

export async function endOfClosing(name) {
  const limit = Date.now() + longestWait;
  while (closingOf(name)) {
    if (Date.now() >= limit) throw new Error(`${name} is still restarting. Try again in a moment`);
    await exec("sleep", [String(pause)]);
  }
}
