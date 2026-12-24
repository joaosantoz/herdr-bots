import { exec, hc, knownAgents, setShared, shared } from "herdr";
import { shownName } from "./names.js";

const option = ["--process-model", "in-process"];
const firstWithBackground = [3000, 13, 4];
const longestRead = 5000;
const timeToReadAgain = 10000;
const timeToRestart = 600000;
const mostEarlier = 3;
const readings = new Map();

function numberIn(text) {
  const numbers = new Set(text.match(/(?<![\d.])\d+\.\d+\.\d+/g));
  return numbers.size === 1 ? [...numbers][0].split(".").map(Number) : null;
}

async function readVersion(program) {
  try {
    const { code, stdout } = await exec(program, ["version"], { timeout: longestRead });
    return code === 0 ? numberIn(stdout) : null;
  } catch {
    return null;
  }
}

function versionOf(program) {
  const known = readings.get(program);
  if (known && Math.abs(Date.now() - known.time) < timeToReadAgain) return known.version;
  const version = readVersion(program);
  readings.set(program, { time: Date.now(), version });
  return version;
}

function hasBackground(version) {
  const place = version.findIndex((part, index) => part !== firstWithBackground[index]);
  return place < 0 || version[place] > firstWithBackground[place];
}

export async function processOptions({ key, run }) {
  if (key !== "devin") return { options: [], problem: null };
  const version = await versionOf(run[0]);
  if (!version) return { options: [], problem: "Couldn't read the version of Devin, so the app can't tell if it ends with its terminal" };
  return { options: hasBackground(version) ? option : [], problem: null };
}

const findDevin = async () => (await knownAgents()).find(({ key, installed }) => key === "devin" && installed);

export async function isVersionKnown() {
  const devin = await findDevin();
  return !devin || !(await processOptions(devin)).problem;
}

export async function checkVersion() {
  const devin = await findDevin();
  const { problem } = devin ? await processOptions(devin) : { problem: null };
  if (problem) throw new Error(problem);
}

async function mayHaveBackground() {
  const devin = await findDevin();
  const version = devin ? await versionOf(devin.run[0]) : null;
  return !version || hasBackground(version);
}

async function readTerminal(address) {
  const { code, stdout, stderr } = await hc(["get", "--json", "--", address]);
  if (code !== 0) throw new Error(stderr.trim());
  return JSON.parse(stdout);
}

const argumentsOf = async (address) => (await readTerminal(address).catch(() => null))?.argv ?? [];

const endsWithTerminal = (given) => given.some((part, index) => part === option[0] && given[index + 1] === option[1]);

const allowed = () => shared("bots.devinAnyway") ?? {};

const isAllowed = (name, address) => allowed()[name]?.address === address && Math.abs(Date.now() - allowed()[name].time) < timeToRestart;

const isAllowedFor = (name, address, change) => isAllowed(name, address) && allowed()[name].change === change;

export const restartAnyway = ({ name, address }, change) => setShared("bots.devinAnyway", { ...allowed(), [name]: { address, change, time: Date.now() } });

const asked = () => shared("bots.devinAsked") ?? {};

export const askToRestart = (name, change) => setShared("bots.devinAsked", { ...asked(), [name]: change });

export function allowAsked(bot) {
  if (asked()[bot.name] !== undefined) restartAnyway(bot, asked()[bot.name]);
}

export function endDevinAnyway(name) {
  if (asked()[name] !== undefined) {
    const { [name]: _answered, ...unanswered } = asked();
    setShared("bots.devinAsked", unanswered);
  }
  const { [name]: ended, ...others } = allowed();
  if (ended) setShared("bots.devinAnyway", others);
}

export async function outlivesTerminal({ name, agent, address }, change) {
  if (agent !== "devin" || !address || isAllowedFor(name, address, change)) return false;
  return !endsWithTerminal(await argumentsOf(address)) && (await mayHaveBackground());
}

export const outlivesNotice = (name) => `The Devin of ${shownName(name)} may go on working after its terminal closes, and then two would work at the same time. Stop its work in the terminal, and then restart it anyway`;

async function lastTerminalOf({ name, folder }) {
  const { code, stdout, stderr } = await hc(["ls", "--all", "--json"]);
  if (code !== 0) throw new Error(stderr.trim());
  const ended = (JSON.parse(stdout).terminals ?? []).filter((terminal) => terminal.name === name && terminal.cwd === folder && terminal.state === "finished");
  const latest = await Promise.all(ended.slice(-mostEarlier).map(({ address }) => readTerminal(address)));
  return latest.toReversed().toSorted((first, second) => (second.finished_ms ?? 0) - (first.finished_ms ?? 0))[0] ?? null;
}

export async function mayStillWork(bot) {
  const last = await lastTerminalOf(bot);
  const given = last?.argv ?? [];
  const isDevin = given.some((part) => part.split("/").at(-1) === "devin");
  return isDevin && !isAllowed(bot.name, last.address) && !endsWithTerminal(given) && mayHaveBackground();
}
