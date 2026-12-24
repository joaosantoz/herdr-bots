import { exec, hc, notify } from "herdr";
import { hold, isHeld, isResting, release } from "./bot-lock.js";
import { closeTerminal, closingOf, explainFate, fateOf, forgetClosing } from "./closings.js";
import { askToRestart, endDevinAnyway, isVersionKnown, outlivesNotice, outlivesTerminal } from "./devin-process.js";
import { awaitsHandoff } from "./handoff.js";
import { isRecognized } from "./known-folders.js";
import { runsInBackground } from "./subagents.js";
import { appearance, checkStart, isFree, openTerminal, readBot } from "./team.js";
import { endRestartAnyway, forgetClosedTerminal, isClear } from "./unsent-text.js";
import { showWait } from "./waits.js";
import { shownName } from "./names.js";

const timeToSettle = 5000;
const timeToLookAgain = 5000;
const mostSaves = 2;

async function listTerminals(options) {
  const result = await hc(["ls", "--json", ...options]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout).terminals;
}

export const terminalOf = async (bot) => (await listTerminals([])).find((terminal) => terminal.state === "live" && terminal.name === bot.name && terminal.cwd === bot.folder) ?? null;

export const wasStarted = async (label) => (await listTerminals(["--all", "--label", label])).length > 0;

function forgetAnyway(name) {
  endRestartAnyway(name);
  endDevinAnyway(name);
}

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
    this.told = new Map();
    this.failedSaves = new Map();
  }

  follow(changes) {
    const names = changes.map((change) => change.bot);
    const ids = changes.map((change) => change.id);
    const gone = [...this.free.keys()].filter((name) => !names.includes(name) || (this.held.has(name) && !ids.includes(this.held.get(name).id)));
    gone.forEach((name) => this.forget(name));
    [...this.asked].filter(([, id]) => !ids.includes(id)).forEach(([name]) => {
      this.asked.delete(name);
      forgetAnyway(name);
    });
  }

  waits(name) {
    return Date.now() < (this.looks.get(name) ?? 0);
  }

  letsRoomsPass(name) {
    return Boolean(this.held.get(name)?.letsRoomsPass) && this.waits(name);
  }

  permissionOf(change) {
    return `${this.constructor.name} ${change.id}`;
  }

  askFor(name, change) {
    if (this.asked.get(name) === change.id) return;
    forgetAnyway(name);
    this.asked.set(name, change.id);
  }

  tell(name, change) {
    if (this.told.get(name) === change.id) return;
    this.told.set(name, change.id);
    notify({ title: `${shownName(name)} waits for you to restart it`, body: outlivesNotice(name) });
  }

  forget(name) {
    forgetAnyway(name);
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
    if (closingOf(bot.name)) return false;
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
    const wait = await this.look(bot, change);
    this.held.set(bot.name, { id: change.id, letsRoomsPass: ["background", "unopened", "process"].includes(wait) });
    showWait(bot.name, wait);
    if (wait === "process") {
      askToRestart(bot.name, this.permissionOf(change));
      this.tell(bot.name, change);
    }
    return !wait;
  }

  async look(bot, change) {
    const [opened, isFreeOfText] = await Promise.all([openedAt(bot.address), isClear(bot, "restart")]);
    if (!isFreeOfText) return "terminal";
    if (opened === null) return "unopened";
    if (await runsInBackground(bot, opened)) return "background";
    return bot.agent === "devin" && (await isVersionKnown()) && (await outlivesTerminal(bot, this.permissionOf(change))) ? "process" : null;
  }

  async begin(change, bot, terminal) {
    if ((terminal?.address ?? null) !== readBot(bot.name).address) return;
    if (!terminal) {
      await this.keepForNextStart(change);
      return;
    }
    const { problem } = await attempt(() => checkStart(bot));
    if (problem) {
      await this.giveUp(change, bot, problem);
      return;
    }
    const claimed = await this.claim(change, terminal.address);
    if (!claimed) return;
    const { value: outlives, problem: unchecked } = await attempt(() => outlivesTerminal({ ...bot, address: terminal.address }, this.permissionOf(change)));
    if (outlives || unchecked || !isFree(readBot(bot.name))) {
      await this.returnToLine(claimed);
      return;
    }
    const refusal = await closeTerminal({ ...bot, address: terminal.address }, { label: this.labelOf(claimed) });
    if (refusal) {
      await this.giveUp(claimed, bot, refusal);
      return;
    }
    await this.start(claimed, bot);
  }

  async fateOf(change, bot, terminal) {
    const closing = closingOf(bot.name);
    if (closing?.label !== this.labelOf(change)) return "unknown";
    return terminal && terminal.address !== closing.address ? "started" : fateOf(bot.name, closing);
  }

  async resume(change, bot, terminal) {
    const fate = await this.fateOf(change, bot, terminal);
    if (fate === "closing") return;
    if (fate === "closed") {
      await this.start(change, bot);
      return;
    }
    if (this.failedSaves.has(change.id)) {
      await this.giveUp(change, bot, this.failedSaves.get(change.id).problem);
      return;
    }
    await this.returnToLine(change);
    this.settle(change, bot.name, fate);
  }

  async start(change, bot) {
    const { problem } = await attempt(() => this.saveBeforeStart(change, bot));
    if (!problem) {
      await this.open(change, bot);
      return;
    }
    const times = (this.failedSaves.get(change.id)?.times ?? 0) + 1;
    this.failedSaves.set(change.id, { times, problem });
    if (times < mostSaves) throw new Error(problem);
    await this.openAsBefore(change, bot);
    await this.giveUp(change, bot, problem);
  }

  async finish(change, bot, terminal) {
    const fate = terminal || (await wasStarted(this.labelOf(change))) ? "started" : await this.fateOf(change, bot, terminal);
    if (fate === "closing") return;
    if (fate === "closed") {
      await this.open(change, bot);
      return;
    }
    await this.end(change, bot, null);
    this.settle(change, bot.name, fate === "unknown" ? "gone" : fate);
  }

  settle(change, name, fate) {
    const closing = closingOf(name);
    if (closing && closing.label !== this.labelOf(change)) return;
    forgetClosing(name);
    explainFate(name, fate);
  }

  async openAsBefore(change, bot) {
    const { address, label } = closingOf(bot.name);
    const { value, problem } = await opened(bot, label, address);
    forgetClosing(bot.name);
    if (problem) notify({ title: `Couldn't start ${bot.name}`, body: problem, level: "error" });
    if (value) await appearance(bot.name, value);
  }

  async open(change, bot) {
    const { value: address, problem } = await opened(bot, this.labelOf(change), change.terminal);
    await this.end(change, bot, problem);
    forgetClosing(bot.name);
    if (problem) return;
    this.looks.delete(bot.name);
    forgetClosedTerminal(bot.name, address);
    this.watch(change, bot, address);
    await appearance(bot.name, address);
  }
}
