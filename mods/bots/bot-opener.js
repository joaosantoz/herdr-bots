import { beginningOf, cleaned } from "./requests.js";
import { canBeSent, failUnsentRun } from "./tasks.js";
import { problemWithStart, readBot } from "./team.js";

const patience = 20000;
const longestReason = 300;

function errorOfHc(problem) {
  try {
    return JSON.parse(problem).error ?? {};
  } catch {
    return {};
  }
}

const isNameTaken = (problem) => errorOfHc(problem).kind === "name_taken";

function reasonIn(problem) {
  if (!problem) return "It closed before it received the task";
  if (isNameTaken(problem)) return "Another terminal already has this name";
  return beginningOf(cleaned(errorOfHc(problem).message ?? problem), longestReason);
}

export class BotOpener {
  constructor() {
    this.starts = new Map();
  }

  keepOnly(runs) {
    const open = new Set(runs.map((run) => run.id));
    [...this.starts.keys()].filter((id) => !open.has(id)).forEach((id) => this.starts.delete(id));
  }

  async open(run, bot) {
    const start = this.starts.get(run.id);
    if (start) {
      if (Date.now() - start.time >= patience) await this.giveUp(run, bot, start.problem);
      return;
    }
    this.starts.set(run.id, { time: Date.now(), problem: null });
    if (!(await canBeSent(run.id)) || readBot(bot.name).address) {
      this.starts.delete(run.id);
      return;
    }
    const problem = await problemWithStart(bot);
    this.starts.set(run.id, { time: Date.now(), problem });
    if (problem && !isNameTaken(problem)) await this.giveUp(run, bot, problem);
  }

  async giveUp(run, bot, problem) {
    this.starts.delete(run.id);
    await failUnsentRun(run.id, `Couldn't start ${bot.name}. ${reasonIn(problem)}`, "waiting");
  }
}
