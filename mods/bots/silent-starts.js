import { hc, notify, setShared, shared } from "herdr";
import { whenFree } from "./bot-lock.js";
import { readDraft } from "./draft.js";
import { runsInBackground } from "./subagents.js";
import { appearance, neverReported, openTerminal, readBot } from "./team.js";

const timeToLookAgain = 5000;
const working = /esc to interrupt/;

const silent = () => shared("bots.silent") ?? {};

function keep(name, seen) {
  const { [name]: previous, ...others } = silent();
  if (!seen && !previous) return;
  setShared("bots.silent", seen ? { ...others, [name]: seen } : others);
}

const isStuck = (bot) => bot.agent === "claude" && bot.status === "blocked" && Boolean(shared("bots.stuck")?.includes(bot.address)) && neverReported(bot.address);

export const isSilent = (bot) => isStuck(bot) && silent()[bot.name]?.address === bot.address;

export const staysSilent = (bot) => isSilent(bot) && Boolean(silent()[bot.name].restarted);

export const silentNotice = (name) => `${name} is on, but the app can't see its state. Messages from other bots reach it without their names. Type /exit in its terminal, then press Start`;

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
  }

  follow(bots, cx) {
    bots.filter((bot) => !["starting", "blocked", "offline", "unknown"].includes(bot.status)).forEach((bot) => keep(bot.name, null));
    bots.filter((bot) => isStuck(bot) && !this.looking.has(bot.name) && Date.now() >= (this.nextLook.get(bot.name) ?? 0)).forEach((bot) => {
      this.looking.add(bot.name);
      this.nextLook.set(bot.name, Date.now() + timeToLookAgain);
      cx.spawn(async () => {
        try {
          await whenFree(bot.name, () => this.look(bot));
        } catch (error) {
          notify({ title: `Couldn't restart ${bot.name}`, body: error.message, level: "error" });
        } finally {
          this.looking.delete(bot.name);
        }
      });
    });
  }

  async look(bot) {
    if ((await readDraft(bot)) !== "none") return;
    const restarted = Boolean(silent()[bot.name]?.restarted);
    keep(bot.name, { address: bot.address, restarted });
    if (restarted || !(await this.isStill(bot))) return;
    const { created_ms: opened } = await readTerminal(bot.address, ["get", "--json"]);
    if (!Number.isFinite(opened) || (await runsInBackground(bot, opened))) return;
    if ((await readDraft(bot)) !== "none" || !(await this.isStill(bot)) || !isStuck(readBot(bot.name))) return;
    await this.restart(bot);
  }

  async isStill(bot) {
    const { text } = await readTerminal(bot.address, ["read", "--json", "--lines", "0"]);
    const last = this.screens.get(bot.address);
    this.screens.set(bot.address, text);
    return text === last && !working.test(text.split("\n").slice(-4).join("\n"));
  }

  async restart(bot) {
    keep(bot.name, { address: bot.address, restarted: true });
    const stopped = await hc(["kill", "--json", "--", bot.address]);
    if (stopped.code !== 0) throw new Error(stopped.stderr.trim());
    this.screens.delete(bot.address);
    await appearance(bot.name, await openTerminal(bot));
  }
}
