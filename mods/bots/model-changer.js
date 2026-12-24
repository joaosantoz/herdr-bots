import { checking, notify } from "herdr";
import { claimChange, endChange, returnToLine, saveBeforeStart, saveForNextStart } from "./model-changes.js";
import { refreshModels } from "./model-lists.js";
import { SafeRestart } from "./safe-restart.js";
import { openForNextRun } from "./task-conversations.js";
import { explainEarlyExit } from "./team.js";
import { forgetWaits } from "./waits.js";
import { shownName } from "./names.js";

const timeToRefresh = 3600000;

export class ModelChanger extends SafeRestart {
  init(cx) {
    if (checking()) return;
    forgetWaits();
    cx.spawn(refreshModels);
    cx.timer.every(timeToRefresh, (cx) => cx.spawn(refreshModels));
  }

  labelOf(change) {
    return `herdr.model-change=${change.id}`;
  }

  keepForNextStart(change) {
    return saveForNextStart(change);
  }

  async claim(change, address) {
    return (await claimChange(change, address)) ? { ...change, terminal: address } : null;
  }

  returnToLine(change) {
    return returnToLine(change);
  }

  async saveBeforeStart(change, bot) {
    const saved = await saveBeforeStart(change);
    if (saved) await openForNextRun(bot);
    return saved;
  }

  async giveUp(change, bot, problem) {
    await endChange(change, "failed", problem);
    notify({ title: `Couldn't change the model of ${shownName(bot.name)}`, body: problem, level: "error" });
  }

  async end(change, bot, problem) {
    await endChange(change, "applied", problem);
    if (problem) notify({ title: `Couldn't start ${shownName(bot.name)}`, body: problem, level: "error" });
  }

  watch(_change, bot, address) {
    explainEarlyExit(bot, address);
  }
}
