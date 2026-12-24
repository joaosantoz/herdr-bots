import { exec, hc } from "herdr";
import { hold, isHeld, isResting, release } from "./bot-lock.js";
import { awaitsHandoff } from "./handoff.js";
import { isRecognized } from "./known-folders.js";
import { runsInBackground } from "./subagents.js";
import { appearance, commandFor, isFree, openTerminal, readBot } from "./team.js";
import { endRestartAnyway, forgetClosedTerminal, isClear } from "./unsent-text.js";
import { showWait } from "./waits.js";

const timeToSettle = 5000;
const timeToLookAgain = 5000;

async function listTerminals(options) {
  const result = await hc(["ls", "--json", ...options]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout).terminals;
}

export const terminalOf = async (bot) => (await listTerminals([])).find((terminal) => terminal.state === "live" && terminal.name === bot.name && terminal.cwd === bot.folder) ?? null;

export const wasStarted = async (label) => (await listTerminals(["--all", "--label", label])).length > 0;

async function attempt(work) {
  try {
    return { value: await work(), problem: null };
  } catch (error) {
    return { value: null, problem: error.message };
  }
}

async function openedAt(address) {
  const { value } = await attempt(async () => JSON.parse((await hc(["get", "--json", "--", address])).stdout).created_ms);
  return Number.isFinite(value) ? value : null;
}

export async function opened(bot, label, closed) {
  const first = await attempt(() => openTerminal(bot, label));
  if (!first.problem) return first;
  await exec("sleep", ["1"]);
  return attempt(async () => {
    const terminal = await terminalOf(bot);
    return terminal && terminal.address !== closed ? terminal.address : openTerminal(bot, label);
  });
}

export class SafeRestart {
  constructor() {
    this.free = new Map();
    this.looks = new Map();
    this.held = new Map();
    this.asked = new Map();
  }

  follow(changes) {
    const names = changes.map((change) => change.bot);
    const ids = changes.map((change) => change.id);
    const gone = [...this.free.keys()].filter((name) => !names.includes(name) || (this.held.has(name) && !ids.includes(this.held.get(name).id)));
    gone.forEach((name) => this.forget(name));
    [...this.asked].filter(([, id]) => !ids.includes(id)).forEach(([name]) => {
      this.asked.delete(name);
      endRestartAnyway(name);
    });
  }

  waits(name) {
    return Date.now() < (this.looks.get(name) ?? 0);
  }

  letsRoomsPass(name) {
    return Boolean(this.held.get(name)?.letsRoomsPass) && this.waits(name);
  }

  askFor(name, change) {
    if (this.asked.get(name) === change.id) return;
    endRestartAnyway(name);
    this.asked.set(name, change.id);
  }

  forget(name) {
    endRestartAnyway(name);
    this.free.delete(name);
    this.held.delete(name);
    showWait(name, null);
  }

  async advance(change) {
    const bot = readBot(change.bot);
    if (change.state === "waiting" && !(await this.isReady(change, bot))) return;
    const turn = isResting(bot.name) ? null : hold(bot.name);
    if (!turn) return;
    try {
      if (!(await isRecognized(bot.name))) return;
      const terminal = await terminalOf(bot);
      if (change.state === "waiting") await this.begin(change, bot, terminal);
      if (change.state === "restarting") await this.resume(change, bot, terminal);
      if (change.state === "starting") await this.finish(change, bot, terminal);
    } finally {
      release(turn);
    }
  }

  async isReady(change, bot) {
    if (bot.status === "offline") return true;
    if (isHeld(bot.name)) return false;
    if (!isFree(bot) || isResting(bot.name) || awaitsHandoff(bot.name)) {
      this.forget(bot.name);
      return false;
    }
    this.askFor(bot.name, change);
    const known = this.free.get(bot.name);
    if (known?.address !== bot.address) {
      this.free.set(bot.name, { address: bot.address, since: Date.now() });
      showWait(bot.name, "terminal");
    }
    if (Date.now() - this.free.get(bot.name).since < timeToSettle || Date.now() < (this.looks.get(bot.name) ?? 0)) return false;
    this.looks.set(bot.name, Date.now() + timeToLookAgain);
    const wait = await this.look(bot);
    this.held.set(bot.name, { id: change.id, letsRoomsPass: ["background", "unopened"].includes(wait) });
    showWait(bot.name, wait);
    return !wait;
  }

  async look(bot) {
    const [opened, isFreeOfText] = await Promise.all([openedAt(bot.address), isClear(bot, "restart")]);
    if (!isFreeOfText) return "terminal";
    if (opened === null) return "unopened";
    return (await runsInBackground(bot, opened)) ? "background" : null;
  }

  async begin(change, bot, terminal) {
    if ((terminal?.address ?? null) !== readBot(bot.name).address) return;
    if (!terminal) {
      await this.keepForNextStart(change);
      return;
    }
    const { problem } = await attempt(() => commandFor(bot));
    if (problem) {
      await this.giveUp(change, bot, problem);
      return;
    }
    const claimed = await this.claim(change, terminal.address);
    if (!claimed) return;
    if (!isFree(readBot(bot.name))) {
      await this.returnToLine(claimed);
      return;
    }
    const stopped = await hc(["kill", "--json", "--", terminal.address]);
    if (stopped.code !== 0 && (await terminalOf(bot))) {
      await this.giveUp(claimed, bot, stopped.stderr.trim());
      return;
    }
    await this.start(claimed, bot);
  }

  async resume(change, bot, terminal) {
    if (terminal) {
      await this.returnToLine(change);
      return;
    }
    await this.start(change, bot);
  }

  async start(change, bot) {
    if (await this.saveBeforeStart(change, bot)) await this.open(change, bot);
  }

  async finish(change, bot, terminal) {
    if (terminal || (await wasStarted(this.labelOf(change)))) {
      await this.end(change, bot, null);
      return;
    }
    await this.open(change, bot);
  }

  async open(change, bot) {
    const { value: address, problem } = await opened(bot, this.labelOf(change), change.terminal);
    await this.end(change, bot, problem);
    if (problem) return;
    this.looks.delete(bot.name);
    forgetClosedTerminal(bot.name, address);
    this.watch(change, bot, address);
    await appearance(bot.name, address);
  }
}
