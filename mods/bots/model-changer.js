import { checking, exec, hc, notify } from "herdr";
import { hold, isHeld, isResting, release } from "./bot-lock.js";
import { hasDraft } from "./draft.js";
import { awaitsHandoff } from "./handoff.js";
import { claimChange, endChange, returnToLine, saveBeforeStart, saveForNextStart } from "./model-changes.js";
import { refreshModels } from "./model-lists.js";
import { runsInBackground } from "./subagents.js";
import { commandFor, explainEarlyExit, isFree, openTerminal, readBot } from "./team.js";

const timeToSettle = 5000;
const timeToLookAgain = 5000;
const timeToRefresh = 3600000;
const mostLooks = 25;
const mostBlindLooks = 12;

const labelOf = (change) => `herdr.model-change=${change.id}`;

async function listTerminals(options) {
  const result = await hc(["ls", "--json", ...options]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout).terminals;
}

const terminalOf = async (bot) => (await listTerminals([])).find((terminal) => terminal.state === "live" && terminal.name === bot.name && terminal.cwd === bot.folder) ?? null;

const wasStarted = async (change) => (await listTerminals(["--all", "--label", labelOf(change)])).length > 0;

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

async function opened(bot, label, closed) {
  const first = await attempt(() => openTerminal(bot, label));
  if (!first.problem) return first;
  await exec("sleep", ["1"]);
  return attempt(async () => {
    const terminal = await terminalOf(bot);
    return terminal && terminal.address !== closed ? terminal.address : openTerminal(bot, label);
  });
}

async function appearance(name, address) {
  for (let look = 0; look < mostLooks && readBot(name).address !== address; look += 1) await exec("sleep", ["0.2"]);
}

export class ModelChanger {
  constructor() {
    this.free = new Map();
    this.looks = new Map();
    this.blind = new Map();
  }

  follow(changes) {
    const names = changes.map((change) => change.bot);
    [this.free, this.blind].forEach((seen) => [...seen.keys()].filter((name) => !names.includes(name)).forEach((name) => seen.delete(name)));
  }

  init(cx) {
    if (checking()) return;
    cx.spawn(refreshModels);
    cx.timer.every(timeToRefresh, (cx) => cx.spawn(refreshModels));
  }

  async advance(change) {
    const bot = readBot(change.bot);
    if (change.state === "waiting" && !(await this.isReady(change, bot))) return;
    const turn = isResting(bot.name) ? null : hold(bot.name);
    if (!turn) return;
    try {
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
    if (!isFree(bot) || isHeld(bot.name) || isResting(bot.name) || awaitsHandoff(bot.name)) {
      this.free.delete(bot.name);
      return false;
    }
    const known = this.free.get(bot.name);
    if (known?.address !== bot.address) this.free.set(bot.name, { address: bot.address, since: Date.now() });
    if (Date.now() - this.free.get(bot.name).since < timeToSettle || Date.now() < (this.looks.get(bot.name) ?? 0)) return false;
    this.looks.set(bot.name, Date.now() + timeToLookAgain);
    const isClear = await this.look(bot);
    if (isClear !== null) {
      this.blind.delete(bot.name);
      return isClear;
    }
    const looks = (this.blind.get(bot.name) ?? 0) + 1;
    this.blind.set(bot.name, looks);
    if (looks >= mostBlindLooks) await this.giveUp(change, bot, "The app couldn't read its terminal");
    return false;
  }

  async look(bot) {
    const opened = await openedAt(bot.address);
    if (opened === null) return null;
    if (await runsInBackground(bot, opened)) return false;
    const draft = await hasDraft(bot);
    return draft === null ? null : !draft;
  }

  async begin(change, bot, terminal) {
    if ((terminal?.address ?? null) !== readBot(bot.name).address) return;
    if (!terminal) {
      await saveForNextStart(change);
      return;
    }
    const { problem } = await attempt(() => commandFor(bot));
    if (problem) {
      await this.giveUp(change, bot, problem);
      return;
    }
    if (!(await claimChange(change, terminal.address))) return;
    if (!isFree(readBot(bot.name))) {
      await returnToLine(change);
      return;
    }
    const stopped = await hc(["kill", "--json", "--", terminal.address]);
    if (stopped.code !== 0 && (await terminalOf(bot))) {
      await this.giveUp(change, bot, stopped.stderr.trim());
      return;
    }
    await this.start({ ...change, terminal: terminal.address }, bot);
  }

  async giveUp(change, bot, problem) {
    await endChange(change, "failed", problem);
    notify({ title: `Couldn't change the model of ${bot.name}`, body: problem, level: "error" });
  }

  async resume(change, bot, terminal) {
    if (terminal) {
      await returnToLine(change);
      return;
    }
    await this.start(change, bot);
  }

  async start(change, bot) {
    if (await saveBeforeStart(change)) await this.open(change, bot);
  }

  async finish(change, bot, terminal) {
    if (terminal || (await wasStarted(change))) {
      await endChange(change, "applied");
      return;
    }
    await this.open(change, bot);
  }

  async open(change, bot) {
    const { value: address, problem } = await opened(bot, labelOf(change), change.terminal);
    await endChange(change, "applied", problem);
    if (problem) {
      notify({ title: `Couldn't start ${bot.name}`, body: problem, level: "error" });
      return;
    }
    explainEarlyExit(bot, address);
    await appearance(bot.name, address);
  }
}
