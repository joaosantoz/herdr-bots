import { notify } from "herdr";
import { isHeld } from "./bot-lock.js";
import { reasonIn } from "./bot-opener.js";
import { SafeRestart } from "./safe-restart.js";
import { changeConversation, claimConversation, failConversationOf, forgetConversation, hasFailed } from "./task-conversations.js";
import { failUnsentRun } from "./tasks.js";
import { earlyExit, readBot } from "./team.js";
import { shownName } from "./names.js";

export class ConversationOpener extends SafeRestart {
  labelOf(conversation) {
    return `herdr.conversation=${conversation.id}`;
  }

  keepForNextStart() {}

  claim(run, address) {
    return claimConversation(run, address);
  }

  returnToLine(conversation) {
    return forgetConversation(conversation);
  }

  saveBeforeStart(conversation) {
    return changeConversation(conversation, "restarting", "starting");
  }

  async giveUp({ id, run = id, terminal }, bot, problem) {
    const titleFor = (name) => `Couldn't open a new conversation for ${name}`;
    await failConversationOf(run);
    await failUnsentRun(run, `${titleFor(bot.name)}. ${reasonIn(problem)}`, "waiting");
    if (terminal && !(await hasFailed(run))) notify({ title: titleFor(shownName(bot.name)), body: reasonIn(problem), level: "error" });
  }

  async end(conversation, bot, problem) {
    if (problem) {
      await this.giveUp(conversation, bot, problem);
      return;
    }
    await changeConversation(conversation, "starting", "open");
  }

  async watch(conversation, bot, address) {
    const exit = await earlyExit(address);
    const current = readBot(bot.name).address;
    if (!exit || isHeld(bot.name) || (current && current !== address)) return;
    await this.giveUp(conversation, bot, ["It closed right after starting", exit.reason].filter(Boolean).join(": "));
  }
}
