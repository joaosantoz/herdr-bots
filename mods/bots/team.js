import { agents, exec, hc, home, knownAgents, notify, props, run, setShared, shared, terminals, window } from "herdr";
import { drawnAgents, drawnTerminals } from "./drawing.js";
import { continueOptions } from "./antigravity.js";
import { folderOptions } from "./extra-folders.js";
import { findAgents } from "./found-agents.js";
import { isUnknown, refuseUnknown } from "./known-folders.js";
import { sentText } from "./quotes.js";
import { whileHeld } from "./bot-lock.js";
import { choiceOptions } from "./choices.js";
import { query } from "./database.js";
import { mayStillWork, processOptions } from "./devin-process.js";
import { canReadBox, readDraft } from "./draft.js";
import { hasConversation } from "./transcript.js";
import { isShown, showView } from "./views.js";
import { shownName } from "./names.js";
import { showTerminal } from "./terminal-guard.js";
import { holdStopped } from "./unsent-text.js";
import { forgetStop, markStillWorking } from "./stops.js";

const mostLooks = 25;
const secondsToStop = 5;

export const statusLabels = {
  working: "Working",
  blocked: "Needs you",
  idle: "Idle",
  done: "Done",
  starting: "Starting",
  offline: "Offline",
  unknown: "Same bot or a new one?",
};

export const agentNames = { claude: "Claude Code", devin: "Devin", droid: "Droid", antigravity: "Antigravity" };

const longestStart = 10000;

const startsSeen = new Map();

const passingError = /^API Error: (?!.{0,40}\b4\d\d\b)/;

const onlyWaits = /^\d+ .+ still running$/;

const always = (flags) => async () => flags;

const continueFlags = { claude: always(["--continue"]), devin: always(["--continue"]), droid: always(["--resume", "--last"]), antigravity: ({ folder }) => continueOptions(folder) };

// Said each time, so that a mode saved in Antigravity never changes how a bot opens.
const modeOptions = { antigravity: ["--mode", "auto"] };

export const botsRoot = () => String(props()?.botsRoot ?? "~/botz").replace(/^~/, home());

const selected = () => shared("bots.selected") ?? "";

export const selectedBot = () => (selected().startsWith("#") ? null : selected() || null);

export const selectedRoom = () => (selected().startsWith("#") ? selected().slice(1) : null);

function select(key) {
  setShared("bots.selected", key);
  if (!isShown("chat")) showView("chat");
}

export const selectRoom = (name) => select(`#${name}`);

export const selectBot = (name) => select(name);

export function openTerminalOf(name) {
  selectBot(name);
  showTerminal(readBot(name).address);
}

const agentAt = (address, known) => known.find((candidate) => candidate.address === address);

const starter = "herdr-bots";
const stateThenProgram = `printf '\\033]7501;state=working:app=${starter}\\033\\\\'; exec "$@"`;

function reportedBy(terminal, agent) {
  return agent?.app === starter ? "starting" : (agent?.status ?? terminal.status ?? "starting");
}

export const neverReported = (address) => terminals().some((terminal) => terminal.state === "live" && terminal.address === address && reportedBy(terminal, agentAt(address, agents())) === "starting");

function botAmong(name, terminalsNow, agentsNow) {
  const folder = `${botsRoot()}/${name}`;
  const terminal = terminalsNow().find((candidate) => candidate.state === "live" && candidate.name === name && candidate.cwd === folder);
  const savedAgent = shared("bots.agents")?.[name] ?? "claude";
  if (isUnknown(name)) return { name, folder, agent: savedAgent, address: terminal?.address ?? null, status: "unknown", since: null, action: null };
  if (!terminal) return { name, folder, agent: savedAgent, address: null, status: "offline", since: null, action: null };
  const agent = agentAt(terminal.address, agentsNow());
  const reported = reportedBy(terminal, agent);
  const action = terminal.report?.msg ?? null;
  const rests = savedAgent === "claude" && reported === "working" && onlyWaits.test(action ?? "");
  const isStuck = shared("bots.stuck")?.includes(terminal.address);
  const status = { error: "blocked", working: rests ? "idle" : "working", starting: isStuck ? "blocked" : "starting" }[reported] ?? reported;
  const hidden = shared("bots.hidden")?.[name];
  const hidesBox = savedAgent === "claude" && isFree({ status }) && hidden?.address === terminal.address;
  if (hidesBox) return { name, folder, agent: savedAgent, address: terminal.address, status: "blocked", since: hidden.since, action: "A screen in its terminal waits for you", hidesBox };
  const failure = status === "blocked" && terminal.report?.state === "error" ? { failure: passingError.test(action ?? "") ? "passing" : "lasting" } : {};
  return { name, folder, agent: savedAgent, address: terminal.address, status, since: agent?.since ?? null, action, ...failure };
}

export const readBot = (name) => botAmong(name, terminals, agents);

export const drawnBot = (name) => botAmong(name, drawnTerminals, drawnAgents);

// The answers can't change while the same step runs, and are old after a wait: call it again after each await.
export function botsNow() {
  let seen = null;
  const now = () => (seen ??= { terminals: terminals(), agents: agents() });
  return (name) => botAmong(name, () => now().terminals, () => now().agents);
}

export function oncePerBot(known = []) {
  const botOf = botsNow();
  const read = new Map(known.map((bot) => [bot.name, bot]));
  return (name) => {
    if (!read.has(name)) read.set(name, botOf(name));
    return read.get(name);
  };
}

export const hasTerminal = (name) => terminals().some((terminal) => terminal.state === "live" && terminal.name === name);

export function followStarts(names, botOf = botsNow()) {
  const starting = names.map(botOf).filter((bot) => bot.status === "starting").map((bot) => bot.address);
  [...startsSeen.keys()].filter((address) => !starting.includes(address)).forEach((address) => startsSeen.delete(address));
  starting.filter((address) => !startsSeen.has(address)).forEach((address) => startsSeen.set(address, Date.now()));
  const late = starting.filter((address) => Date.now() - startsSeen.get(address) >= longestStart);
  const stuck = (shared("bots.stuck") ?? []).filter((address) => terminals().some((terminal) => terminal.state === "live" && terminal.address === address));
  if (late.length || stuck.length !== (shared("bots.stuck") ?? []).length) setShared("bots.stuck", [...stuck, ...late]);
}

export const isFree = (bot) => bot.status === "idle" || bot.status === "done";

export const hasStopped = (bot) => isFree(bot) || Boolean(bot.hidesBox);

export const canTryAgain = (bot) => bot.failure === "passing";

export const isBusy = (bot) => bot.status === "working" || (bot.status === "blocked" && !bot.hidesBox);

export const hiddenNotice = (name) => `${shownName(name)} has a screen open in its terminal that waits for you`;

export const writesSilently = (bot) => bot.agent === "devin" && bot.status === "working" && window()?.visible !== false;

export async function savedAgentOf(name) {
  const [saved] = await query`select agent from bots where name = ${name}`;
  return saved?.agent ?? null;
}

export const agentOf = async (name) => (await savedAgentOf(name)) ?? "claude";

export async function forgetAgent(name) {
  await query`delete from bots where name = ${name}`;
  setShared("bots.agents", { ...shared("bots.agents"), [name]: "claude" });
}

export async function saveAgent(name, agent) {
  await query`
    begin immediate;
    insert or replace into bots (name, agent) values (${name}, ${agent});
    update model_changes set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where bot = ${name} and agent <> ${agent} and state = 'waiting';
    commit;`;
  setShared("bots.agents", { ...shared("bots.agents"), [name]: agent });
}

export async function loadAgents(names, read = query) {
  const saved = Object.fromEntries((await read`select name, agent from bots`).map((row) => [row.name, row.agent]));
  const agents = Object.fromEntries(names.map((name) => [name, saved[name] ?? "claude"]));
  if (JSON.stringify(agents) !== JSON.stringify(shared("bots.agents"))) setShared("bots.agents", agents);
}

async function programFor(bot) {
  await refuseUnknown(bot.name);
  const wanted = await agentOf(bot.name);
  const isWanted = (agent) => agent.key === wanted && agent.installed;
  const agent = (await knownAgents()).find(isWanted) ?? (await findAgents()).find(isWanted);
  if (!agent) throw new Error(`The agent ${wanted} is not installed on this computer`);
  const fresh = shared("bots.handoffs")?.[bot.name]?.fresh;
  const continues = continueFlags[agent.key] && !fresh && (await hasConversation(agent.key, bot));
  const flags = continues ? await continueFlags[agent.key](bot) : [];
  const { options, problem } = await processOptions(agent);
  const { folders, left } = await folderOptions(bot.name, agent.key);
  return { agent: agent.key, problem, left, command: [...agent.run, ...options, ...(modeOptions[agent.key] ?? []), ...folders, ...flags, ...(await choiceOptions(bot.name, agent.key))] };
}

export async function checkStart(bot) {
  const { problem } = await programFor(bot);
  if (problem) throw new Error(problem);
}

export async function warnOfEarlierDevin(bot) {
  const found = await mayStillWork(bot).catch(() => null);
  if (found === false) return;
  if (found === null) {
    notify({ title: `Couldn't check if an earlier Devin of ${shownName(bot.name)} is still working`, body: "Herdr didn't answer about its terminals. If you closed that Devin a short time ago, run `devin daemon status` in a terminal to look." });
    return;
  }
  notify({ title: `An earlier Devin of ${shownName(bot.name)} may still be working`, body: "Its terminal closed, but its work can go on in the background. Run `devin daemon status` in a terminal to look." });
}

export async function earlyExit(address) {
  await hc(["wait", "--json", "--timeout", "10", "--", address]);
  const state = await hc(["get", "--json", "--", address]);
  if (state.code !== 0 || !JSON.parse(state.stdout).exit_code) return null;
  const screen = await hc(["read", "--json", "--lines", "20", "--", address]);
  if (screen.code !== 0) return null;
  return { reason: JSON.parse(screen.stdout).text.split("\n").findLast((line) => line.trim())?.trim() ?? "" };
}

export async function openTerminal(bot, label = null) {
  const { agent, command, problem, left } = await programFor(bot);
  if (agent === "devin") await warnOfEarlierDevin(bot);
  if (problem) notify({ title: `${shownName(bot.name)} may go on working after its terminal closes`, body: problem });
  if (left.length) notify({ title: `${shownName(bot.name)} starts without ${left.length === 1 ? "a folder" : "some folders"} of its profile`, body: `Not found, moved or not allowed now: ${left.join(", ")}` });
  const first = agent === "claude" ? ["sh", "-c", stateThenProgram, "--"] : [];
  const result = await hc(["run", "--json", "--bg", "--no-parent", "--name", bot.name, "--cwd", bot.folder, "--label", "herdr.space=bots", ...(label ? ["--label", label] : []), "--", ...first, ...command]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout).address;
}

export async function explainEarlyExit(bot, address) {
  const exit = await earlyExit(address);
  if (exit) notify({ title: `${shownName(bot.name)} closed right after starting`, body: exit.reason, level: "error" });
}

export async function problemWithStart(bot, isWanted = () => true) {
  try {
    const exit = await earlyExit(await whileHeld(bot.name, async () => {
      if (!(await isWanted())) throw new Error("It was stopped before it started");
      return openTerminal(bot);
    }));
    return exit && ["It closed right after starting", exit.reason].filter(Boolean).join(": ");
  } catch (error) {
    return error.message;
  }
}

export async function appearance(name, address) {
  for (let look = 0; look < mostLooks && readBot(name).address !== address; look += 1) await exec("sleep", ["0.2"]);
}

export async function restartBot(bot, label = null) {
  try {
    const address = await openTerminal(bot, label);
    explainEarlyExit(bot, address);
    await appearance(bot.name, address);
  } catch (error) {
    notify({ title: `Couldn't start ${shownName(bot.name)}`, body: error.message, level: "error" });
  }
}

export async function startBot(bot) {
  if (bot.address) return;
  try {
    await whileHeld(bot.name, async () => {
      if (!readBot(bot.name).address) await restartBot(bot);
    });
  } catch (error) {
    notify({ title: `Couldn't start ${shownName(bot.name)}`, body: error.message, level: "error" });
  }
}

function goesOn(name, { stdout }) {
  const { outcome } = JSON.parse(stdout || "{}");
  return ["still_working", "unknown"].includes(outcome) && isBusy(readBot(name));
}

export function pressStop(bot, ...options) {
  if (!canReadBox(bot)) holdStopped(bot);
  return hc(["interrupt", "--json", ...options, "--", bot.address]);
}

export async function interruptBot(bot, lastItem, place = {}) {
  const draft = await readDraft(bot);
  const result = await pressStop(bot, "--timeout", String(secondsToStop));
  if (result.code !== 0) {
    notify({ title: `Couldn't stop ${shownName(bot.name)}`, body: result.stderr.trim(), level: "error" });
    return;
  }
  if (goesOn(bot.name, result)) {
    markStillWorking(readBot(bot.name), place);
    return;
  }
  forgetStop(bot.name);
  if (draft !== "none") return;
  const last = lastItem();
  if (last?.kind !== "mine" && last?.kind !== "pending") return;
  if (!canReadBox(bot)) {
    notify({ title: `Look at the terminal of ${shownName(bot.name)}`, body: "The message that you stopped may be back in its text box. The app can't see that box, so it erased nothing. Erase the message there. The next ones wait until you say in the app that the box is clean." });
    return;
  }
  const lines = sentText(last).split("\n").reduce((total, line) => total + 2 + Math.ceil(line.length / 40), 0);
  await hc(["keys", "--json", "--", bot.address, ...Array(lines).fill("ctrl+u")]);
}

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const twoDigits = (number) => String(number).padStart(2, "0");

export function clockTime(timestamp) {
  const date = new Date(timestamp);
  return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

export function fullTime(timestamp) {
  const date = new Date(timestamp);
  return `${weekdays[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}, ${clockTime(timestamp)}`;
}

export const isSameDay = (first, second) => new Date(first).toDateString() === new Date(second).toDateString();

export const dayOf = (timestamp) => (isSameDay(timestamp, Date.now()) ? "Today" : shortTime(timestamp));

export function shortTime(timestamp) {
  const date = new Date(timestamp);
  const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(timestamp).setHours(0, 0, 0, 0)) / 86400000);
  if (daysAgo <= 0) return clockTime(timestamp);
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo < 7) return weekdays[date.getDay()];
  return `${months[date.getMonth()]} ${date.getDate()}`;
}

export const memoryPath = (bot) => `${bot.folder}/MEMORY.md`;
