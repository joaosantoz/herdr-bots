import { exec } from "herdr";
import { findAgents } from "./found-agents.js";
import { agentNames } from "./team.js";

const longestAnswer = 5000;
const oldestSqlite = [3, 38];
const sqliteOfTools = [3, 42];
const findPrograms = 'for name; do command -v "$name" >/dev/null || printf "%s\\n" "$name"; done; :';
const signInOfClaude = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 "$1" auth status </dev/null 2>/dev/null | grep -oE "\\"loggedIn\\": *(true|false)"';

const row = (id, name, state, detail) => ({ id, name, state, detail });

async function ask(program, args) {
  try {
    const { code, stdout } = await exec(program, args, { timeout: longestAnswer });
    return { found: true, text: code === 0 ? stdout.trim() : "" };
  } catch {
    return { found: false, text: "" };
  }
}

const numberIn = (text) => text.match(/\d+(?:\.\d+)+/)?.[0] ?? null;

function isOlder(version, [major, minor]) {
  const [first, second] = version.split(".").map(Number);
  return first < major || (first === major && second < minor);
}

async function checkProgram(id, name, args, effect) {
  const { found, text } = await ask(id, args);
  const version = numberIn(text);
  if (!found) return row(id, name, "missing", effect);
  return version ? row(id, name, "ready", `Version ${version}`) : row(id, name, "unknown", "It is here, but it didn't tell its version.");
}

async function checkSqlite() {
  const checked = await checkProgram("sqlite3", "sqlite3", ["--version"], "The app can't keep its board, rooms and messages without it. It comes with macOS, in /usr/bin: check your PATH.");
  if (checked.state !== "ready") return checked;
  const version = numberIn(checked.detail);
  if (isOlder(version, oldestSqlite)) return { ...checked, state: "missing", detail: `Version ${version} is too old, and the board, the rooms and the messages fail. The app needs 3.38 or later. A newer macOS has it.` };
  if (isOlder(version, sqliteOfTools)) return { ...checked, state: "partial", detail: `Version ${version} works, but the app can't list the skills and connectors of a bot. That needs 3.42 or later. A newer macOS has it.` };
  return checked;
}

async function missingFrom(programs) {
  const { found, text } = await ask("sh", ["-c", findPrograms, "sh", ...programs]);
  return found ? text.split("\n").filter(Boolean) : programs;
}

const effectsOfMac = {
  osascript: "osascript: the app can't show notifications.",
  caffeinate: "caffeinate: the app can't keep the Mac awake.",
  ps: "ps: the app can't see which programs of a bot are running.",
};

async function checkPrograms() {
  const missing = await missingFrom([...Object.keys(effectsOfMac), "bots", "git"]);
  const absent = Object.keys(effectsOfMac).filter((program) => missing.includes(program));
  return [
    row("macos", "Programs of macOS", absent.length ? "missing" : "ready", absent.length ? `${absent.map((program) => effectsOfMac[program]).join(" ")} They come with macOS: check your PATH.` : `${Object.keys(effectsOfMac).join(", ")}`),
    missing.includes("bots")
      ? row("bots", "The bots command", "missing", "The bots can't use the board, rooms or messages from their terminals. Run install.sh again, and add ~/.local/bin to your PATH.")
      : row("bots", "The bots command", "ready", "Found in your PATH"),
    missing.includes("git")
      ? row("git", "git (optional)", "optional", "Only the check of a card uses it, when the bot worked in another folder.")
      : row("git", "git (optional)", "ready", "Found. The app doesn't open it here, because without the Apple tools it can show a window."),
  ];
}

const signInUnknown = {
  antigravity: "The app can't tell if you are signed in. Run `agy login --status` in a terminal to see.",
  devin: "The app can't tell if you are signed in. Run `devin auth status` in a terminal to see.",
  droid: "The app can't tell if you are signed in. Open `droid` in a terminal to see.",
};

async function checkSignIn({ key, run }) {
  const name = agentNames[key];
  if (key !== "claude") return row(key, name, "unknown", `Installed. ${signInUnknown[key]}`);
  const { text } = await ask("sh", ["-c", signInOfClaude, "sh", run[0]]);
  if (text.endsWith("true")) return row(key, name, "ready", "Installed and signed in");
  if (text.endsWith("false")) return row(key, name, "missing", "Installed, but not signed in, so its bots can't answer. Run `claude auth login` in a terminal.");
  return row(key, name, "unknown", "Installed. The app can't tell if you are signed in. Run `claude auth status` in a terminal to see.");
}

async function checkAgents() {
  try {
    const agents = await findAgents();
    const isAnyInstalled = agents.some(({ key, installed }) => installed && agentNames[key]);
    const none = isAnyInstalled ? [] : [row("agents", "Agents", "missing", "No agent is installed, so no bot can start. Install Claude Code, Devin, Droid or Antigravity.")];
    const checked = Object.keys(agentNames).map((key) => {
      const agent = agents.find((candidate) => candidate.key === key);
      if (!agent) return row(key, agentNames[key], "optional", "It isn't in programs.json, so New bot doesn't offer it. Run install.sh again to add it.");
      return agent.installed ? checkSignIn(agent) : row(key, agentNames[key], "optional", "Not installed, so New bot doesn't offer it.");
    });
    return [...none, ...(await Promise.all(checked))];
  } catch (error) {
    return [row("agents", "Agents", "unknown", `Couldn't check the installed agents: ${error.message}`)];
  }
}

export async function checkMac() {
  const rows = await Promise.all([
    checkProgram("herdr-app", "Herdr", ["--version"], "The command herdr-app wasn't found, and install.sh needs it. If it is in ~/.local/bin, add that folder to your PATH."),
    checkProgram("hc", "hc", ["--version"], "The bots can't use the bots command, and the app can't see the text box of Claude Code. It comes with Herdr: check your PATH."),
    checkSqlite(),
    checkProgram("perl", "perl", ["-e", 'printf "%vd", $^V'], "The app can't read the conversations or the text box of Claude Code. It comes with macOS: check your PATH."),
    checkPrograms(),
    checkAgents(),
  ]);
  return rows.flat();
}
