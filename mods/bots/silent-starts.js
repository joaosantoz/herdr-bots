import { hc, notify, setShared, shared } from "herdr";
import { whenFree } from "./bot-lock.js";
import { readDraft } from "./draft.js";
import { runsInBackground } from "./subagents.js";
import { opened, terminalOf, wasStarted } from "./safe-restart.js";
import { appearance, neverReported, readBot } from "./team.js";
import { shownName } from "./names.js";

const timeToLookAgain = 5000;
const timeToOpen = 20000;
const looksToAsk = 2;
const working = /esc to interrupt/;

const silent = () => shared("bots.silent") ?? {};

function keep(name, seen) {
  const { [name]: previous, ...others } = silent();
  if (!seen && !previous) return;
  setShared("bots.silent", seen ? { ...others, [name]: seen } : others);
}

const isStuck = (bot) => bot.agent === "claude" && bot.status === "blocked" && Boolean(shared("bots.stuck")?.includes(bot.address)) && neverReported(bot.address);

const isOpening = (bot) => Boolean(silent()[bot.name]?.openingSince);

const labelOf = ({ address, openingSince }) => `herdr-bots.silent=${address}-${openingSince}`;

const isRecent = (time) => Math.abs(Date.now() - time) < timeToOpen;

const seenIn = (bot) => (silent()[bot.name]?.address === bot.address ? silent()[bot.name] : null);

export const isSilent = (bot) => isStuck(bot) && seenIn(bot)?.draft === "none";

export const staysSilent = (bot) => isSilent(bot) && seenIn(bot).restarted;

export function mayStillRestart(bot) {
  if (!isStuck(bot)) return false;
  const seen = seenIn(bot);
  if (["unknown", "text"].includes(seen?.draft)) return seen.looks < looksToAsk;
  return !seen?.restarted;
}

export const silentNotice = (name) => `${shownName(name)} is on, but the app can't see its state. Type /exit in its terminal, then press Start`;

async function readTerminal(address, command) {
  const result = await hc([...command, "--", address]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout);
}

export class SilentStarts {
  constructor() {
    this.screens = new Map();
    this.nextLook = new Map();
    this.looking = new Set();
    this.told = new Map();
  }

  follow(bots, cx) {
    bots.filter((bot) => !["starting", "blocked", "offline", "unknown"].includes(bot.status)).forEach((bot) => keep(bot.name, null));
    bots.filter((bot) => isOpening(bot) && bot.address && bot.address !== silent()[bot.name].address).forEach((bot) => keep(bot.name, { address: silent()[bot.name].address, restarted: true }));
    bots.filter((bot) => (isStuck(bot) || isOpening(bot)) && !this.looking.has(bot.name) && Date.now() >= (this.nextLook.get(bot.name) ?? 0)).forEach((bot) => {
      this.looking.add(bot.name);
      this.nextLook.set(bot.name, Date.now() + timeToLookAgain);
      cx.spawn(async () => {
        try {
          await whenFree(bot.name, async () => {
            await (isOpening(bot) ? this.finish(bot) : this.look(bot));
            this.told.delete(bot.name);
          });
        } catch (error) {
          this.tell(bot.name, error.message);
        } finally {
          this.looking.delete(bot.name);
        }
      });
    });
  }

  tell(name, body) {
    const told = this.told.get(name) ?? [];
    if (told.includes(body)) return;
    this.told.set(name, [...told, body]);
    notify({ title: `Couldn't restart ${shownName(name)}`, body, level: "error" });
  }

  async look(bot) {
    const draft = await readDraft(bot);
    this.record(bot, draft);
    if (draft !== "none" || silent()[bot.name].restarted || !(await this.isStill(bot))) return;
    const { created_ms: opened } = await readTerminal(bot.address, ["get", "--json"]);
    if (!Number.isFinite(opened) || (await runsInBackground(bot, opened))) return;
    if ((await readDraft(bot)) !== "none" || !(await this.isStill(bot)) || !isStuck(readBot(bot.name))) return;
    await this.restart(bot);
  }

  record(bot, draft) {
    const seen = seenIn(bot);
    if (draft === "text" && seen?.draft === "none" && seen.restarted) return;
    keep(bot.name, { address: bot.address, restarted: Boolean(silent()[bot.name]?.restarted), draft, looks: seen?.draft === draft ? seen.looks + 1 : 1 });
  }

  async isStill(bot) {
    const { text } = await readTerminal(bot.address, ["read", "--json", "--lines", "0"]);
    const last = this.screens.get(bot.address);
    this.screens.set(bot.address, text);
    return text === last && !working.test(text.split("\n").slice(-4).join("\n"));
  }

  async restart(bot) {
    const seen = silent()[bot.name];
    const opening = { ...seen, restarted: true, openingSince: Date.now() };
    keep(bot.name, opening);
    const stopped = await hc(["kill", "--json", "--", bot.address]);
    if (stopped.code !== 0) {
      keep(bot.name, { ...seen, restarted: true });
      throw new Error(stopped.stderr.trim());
    }
    this.screens.delete(bot.address);
    await this.open(bot, opening);
  }

  async finish(bot) {
    const opening = silent()[bot.name];
    const { address, openingSince } = opening;
    const terminal = await terminalOf(bot);
    if (!terminal && isRecent(openingSince) && !(await wasStarted(labelOf(opening)))) {
      await this.open(bot, opening);
      return;
    }
    keep(bot.name, { address, restarted: terminal?.address !== address });
  }

  async open(bot, opening) {
    const { address: closed } = opening;
    const label = labelOf(opening);
    const terminal = await terminalOf(bot);
    const { value: address, problem } = terminal && terminal.address !== closed ? { value: terminal.address } : await opened(bot, label, closed);
    keep(bot.name, { address: closed, restarted: true });
    if (problem) throw new Error(problem);
    await appearance(bot.name, address);
  }
}
