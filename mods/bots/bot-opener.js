import { isRecognized } from "./known-folders.js";
import { beginningOf, cleaned } from "./requests.js";
import { failConversationOf, openForRun } from "./task-conversations.js";
import { canBeSent, failUnsentRun } from "./tasks.js";
import { problemWithStart, readBot } from "./team.js";

const patience = 20000;
const timeToReturn = 3000;
const longestReason = 10000;
const cutNotice = "…\n(The rest of this reason was left out.)";

function errorOfHc(problem) {
  try {
    return JSON.parse(problem).error ?? {};
  } catch {
    return {};
  }
}

const isNameTaken = (problem) => errorOfHc(problem).kind === "name_taken";

export function reasonIn(problem) {
  if (!problem) return "It closed before it received the task";
  if (isNameTaken(problem)) return "Another terminal already has this name";
  const reason = cleaned(errorOfHc(problem).message ?? problem);
  return reason.length > longestReason ? `${beginningOf(reason, longestReason)}${cutNotice}` : reason;
}

export class BotOpener {
  constructor() {
    this.starts = new Map();
    this.absences = new Map();
  }

  follow(runs) {
    const open = new Set(runs.map((run) => run.id));
    [...this.starts.keys()].filter((id) => !open.has(id)).forEach((id) => this.starts.delete(id));
    const absent = runs.filter((run) => run.is_from_bot && readBot(run.bot).status === "offline").map((run) => run.bot);
    this.absences = new Map(absent.map((name) => [name, this.absences.get(name) ?? Date.now()]));
  }

  async open(run, bot) {
    const start = this.starts.get(run.id);
    if (start) {
      if (Date.now() - start.time >= patience) await this.giveUp(run, bot, start.problem);
      return;
    }
    if (Date.now() - this.absences.get(bot.name) < timeToReturn) return;
    this.starts.set(run.id, { time: Date.now(), problem: null });
    if (!(await canBeSent(run.id)) || !(await isRecognized(bot.name)) || readBot(bot.name).address) {
      this.starts.delete(run.id);
      return;
    }
    await openForRun(run, bot);
    const problem = await problemWithStart(bot, () => canBeSent(run.id));
    this.starts.set(run.id, { time: Date.now(), problem });
    if (isNameTaken(problem)) await failConversationOf(run.id);
    if (problem && !isNameTaken(problem)) await this.giveUp(run, bot, problem);
  }

  async giveUp(run, bot, problem) {
    this.starts.delete(run.id);
    await failConversationOf(run.id);
    await failUnsentRun(run.id, `Couldn't start ${bot.name}. ${reasonIn(problem)}`, "waiting");
  }
}
