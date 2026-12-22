import { agents, hc, home, knownAgents, notify, props, setShared, shared, terminals, window } from "herdr";
import { query } from "./database.js";
import { readTranscript } from "./transcript.js";

export const statusLabels = {
  working: "Working",
  blocked: "Needs you",
  idle: "Idle",
  done: "Done",
  starting: "Starting",
  offline: "Offline",
};

export const botsRoot = () => String(props()?.botsRoot ?? "~/botz").replace(/^~/, home());

const selected = () => shared("bots.selected") ?? "";

export const selectedBot = () => (selected().startsWith("#") ? null : selected() || null);

export const selectedRoom = () => (selected().startsWith("#") ? selected().slice(1) : null);

export const selectRoom = (name) => setShared("bots.selected", `#${name}`);

export const selectBot = (name) => setShared("bots.selected", name);

export function readBot(name) {
  const folder = `${botsRoot()}/${name}`;
  const terminal = terminals().find((candidate) => candidate.state === "live" && candidate.name === name && candidate.cwd === folder);
  if (!terminal) return { name, folder, address: null, status: "offline", action: null };
  const agent = agents().find((candidate) => candidate.address === terminal.address);
  const reported = agent?.status ?? terminal.status ?? "starting";
  const status = reported === "error" ? "blocked" : reported;
  return { name, folder, address: terminal.address, status, app: terminal.report?.app ?? null, action: terminal.report?.msg ?? null };
}

export const writesSilently = (bot) => bot.app === "devin" && bot.status === "working" && window()?.visible !== false;

export async function agentOf(name) {
  const [saved] = await query`select agent from bots where name = ${name}`;
  return saved?.agent ?? "claude";
}

async function commandFor(bot) {
  const installed = (await knownAgents()).filter((agent) => agent.installed);
  const wanted = await agentOf(bot.name);
  const agent = installed.find((candidate) => candidate.key === wanted);
  if (!agent) throw new Error(`The agent ${wanted} is not installed on this computer`);
  const continues = agent.key === "claude" && (await readTranscript(bot, 60)).length > 0;
  return continues ? [...agent.run, "--continue"] : agent.run;
}

export async function startBot(bot) {
  if (bot.address) return;
  try {
    const command = await commandFor(bot);
    const result = await hc(["run", "--json", "--bg", "--no-parent", "--name", bot.name, "--cwd", bot.folder, "--label", "herdr.space=bots", "--", ...command]);
    if (result.code !== 0) throw new Error(result.stderr.trim());
  } catch (error) {
    notify({ title: `Couldn't start ${bot.name}`, body: error.message, level: "error" });
  }
}

export async function interruptBot(bot, lastItem) {
  const result = await hc(["interrupt", "--json", "--", bot.address]);
  if (result.code !== 0) {
    notify({ title: `Couldn't stop ${bot.name}`, body: result.stderr.trim(), level: "error" });
    return;
  }
  const last = lastItem();
  if (last?.kind !== "mine" && last?.kind !== "pending") return;
  const lines = last.text.split("\n").reduce((total, line) => total + 2 + Math.ceil(line.length / 40), 0);
  await hc(["keys", "--json", "--", bot.address, ...Array(lines).fill("ctrl+u")]);
}

export function shortTime(timestamp) {
  const date = new Date(timestamp);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const daysAgo = Math.ceil((midnight - date) / 86400000);
  const two = (number) => String(number).padStart(2, "0");
  if (daysAgo <= 0) return `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo < 7) return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getDay()];
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()]} ${date.getDate()}`;
}

export const memoryPath = (bot) => `${bot.folder}/MEMORY.md`;
