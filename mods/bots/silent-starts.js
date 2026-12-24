import { hc, notify, setShared, shared } from "herdr";
import { whenFree } from "./bot-lock.js";
import { readDraft } from "./draft.js";
import { runsInBackground } from "./subagents.js";
import { opened, terminalOf } from "./safe-restart.js";
import { appearance, neverReported, readBot } from "./team.js";

const timeToLookAgain = 5000;
const working = /esc to interrupt/;

const silent = () => shared("bots.silent") ?? {};

function keep(name, seen) {
  const { [name]: previous, ...others } = silent();
  if (!seen && !previous) return;
  setShared("bots.silent", seen ? { ...others, [name]: seen } : others);
}

const isStuck = (bot) => bot.agent === "claude" && bot.status === "blocked" && Boolean(shared("bots.stuck")?.includes(bot.address)) && neverReported(bot.address);

const isClosed = (bot) => bot.status === "offline" && Boolean(silent()[bot.name]?.isOpening);

export const isSilent = (bot) => isStuck(bot) && silent()[bot.name]?.address === bot.address;

export const silentNotice = (name) => `${name} is on, but the app can't see its state. Type /exit in its terminal, then press Start`;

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
    this.told = new Set();
  }

  follow(bots, cx) {
    bots.filter((bot) => !["starting", "blocked", "offline", "unknown"].includes(bot.status)).forEach((bot) => keep(bot.name, null));
    bots.filter((bot) => (isStuck(bot) || isClosed(bot)) && !this.looking.has(bot.name) && Date.now() >= (this.nextLook.get(bot.name) ?? 0)).forEach((bot) => {
      this.looking.add(bot.name);
      this.nextLook.set(bot.name, Date.now() + timeToLookAgain);
      cx.spawn(async () => {
        try {
          await whenFree(bot.name, async () => {
            await (isClosed(bot) ? this.open(bot) : this.look(bot));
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
    if (this.told.has(name)) return;
    this.told.add(name);
    notify({ title: `Couldn't restart ${name}`, body, level: "error" });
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
    keep(bot.name, { address: bot.address, restarted: true, isOpening: true });
    const stopped = await hc(["kill", "--json", "--", bot.address]);
    if (stopped.code !== 0) {
      keep(bot.name, { address: bot.address, restarted: true });
      throw new Error(stopped.stderr.trim());
    }
    this.screens.delete(bot.address);
    await this.open(bot);
  }

  async open(bot) {
    const { address: closed } = silent()[bot.name];
    const terminal = await terminalOf(bot);
    const { value: address, problem } = terminal && terminal.address !== closed ? { value: terminal.address } : await opened(bot, null, closed);
    keep(bot.name, { address: closed, restarted: true });
    if (problem) throw new Error(problem);
    await appearance(bot.name, address);
  }
}
