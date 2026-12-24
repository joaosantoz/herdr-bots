import { notify } from "herdr";
import { isHeld, whenFree } from "./bot-lock.js";
import { readChoice, sameChoice } from "./choices.js";
import { closingOf, cutClosings, explainFate, fateOf, forgetClosing } from "./closings.js";
import { query } from "./database.js";
import { opened, terminalOf, wasStarted } from "./safe-restart.js";
import { noteRestart } from "./silent-starts.js";
import { agentOf, appearance, explainEarlyExit, readBot } from "./team.js";

const timeToLookAgain = 1000;

async function belongsToWork({ label }) {
  const rows = await query`
    select 1 from model_changes where 'herdr.model-change=' || id = ${label} and state in ('restarting', 'starting')
    union all select 1 from bot_conversations where 'herdr.conversation=' || id = ${label} and state in ('restarting', 'starting')`;
  return rows.length > 0;
}

async function explainChoice(name, choice) {
  if (!choice || ((await agentOf(name)) === choice.agent && sameChoice(readChoice(name, choice.agent), choice))) return;
  notify({ title: `Couldn't change ${name}`, body: `Herdr closed before it saved ${choice.label || "the change"}. The bot keeps what it had before`, level: "error" });
}

export class CutRestarts {
  constructor() {
    this.looking = new Set();
    this.nextLook = new Map();
    this.told = new Map();
  }

  follow(cx) {
    cutClosings().map(([name]) => name).filter((name) => !this.looking.has(name) && !isHeld(name) && Date.now() >= (this.nextLook.get(name) ?? 0)).forEach((name) => {
      this.looking.add(name);
      this.nextLook.set(name, Date.now() + timeToLookAgain);
      cx.spawn(async () => {
        try {
          await whenFree(name, () => this.finish(name));
          this.told.delete(name);
        } catch (error) {
          this.tell(name, error.message);
        } finally {
          this.looking.delete(name);
        }
      });
    });
  }

  tell(name, body) {
    if (this.told.get(name) === body) return;
    this.told.set(name, body);
    notify({ title: `Couldn't finish the restart of ${name}`, body, level: "error" });
  }

  async finish(name) {
    const closing = closingOf(name);
    if (!closing || (await belongsToWork(closing))) return;
    const bot = readBot(name);
    const terminal = await terminalOf(bot);
    const isStarted = (terminal && terminal.address !== closing.address) || (await wasStarted(closing.label));
    const fate = isStarted ? "started" : await fateOf(name, closing);
    if (fate === "closing") return;
    if (fate === "closed") await this.open(bot, closing);
    forgetClosing(name);
    if (closing.isSilent) noteRestart(name, closing.address, fate !== "open");
    explainFate(name, fate);
    if (fate !== "replaced") await explainChoice(name, closing.choice);
  }

  async open(bot, { address: closed, label }) {
    const { value: address, problem } = await opened(bot, label, closed);
    if (problem) {
      notify({ title: `Couldn't start ${bot.name}`, body: problem, level: "error" });
      return;
    }
    explainEarlyExit(bot, address);
    await appearance(bot.name, address);
  }
}
