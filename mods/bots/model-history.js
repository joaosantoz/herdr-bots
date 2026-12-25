import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { readChoice, sameChoice } from "./choices.js";
import { theme } from "./drawing.js";
import { cancelChange, readChanges, undoChange } from "./model-changes.js";
import { changeableAgents } from "./model-lists.js";
import { isPaused } from "./pause.js";
import { choiceButton, quietButton } from "./pieces.js";
import { agentNames, hiddenNotice, isFree, openTerminalOf, shortTime } from "./team.js";
import { waitOf, waitsForUser, wayToContinue } from "./waits.js";
import { shownName } from "./names.js";

const changesShown = 5;
const timeBetweenClicks = 1000;

const nameOf = (label) => label || "Default";

const isEnded = (change) => change.state === "applied";

const previousOf = (change) => ({ model: change.previous_model, effort: change.previous_effort });

function undoable(bot, changes) {
  const last = changes.find((change) => isEnded(change) && change.agent === bot.agent);
  if (!last || changes.some((change) => !isEnded(change)) || !changeableAgents.includes(bot.agent)) return null;
  return sameChoice(last, readChoice(bot.name, bot.agent)) && !sameChoice(last, previousOf(last)) ? last : null;
}

function progressOf(change, bot) {
  if (change.state !== "waiting") return `${shownName(bot.name)} is restarting with it.`;
  if (bot.status === "unknown") return `It waits for you to say if ${shownName(bot.name)} is the same bot.`;
  if (isPaused()) return "Everything is paused, so it waits until you continue.";
  if (bot.status === "offline") return `${shownName(bot.name)} is off and uses it when it starts.`;
  if (bot.hidesBox) return `${hiddenNotice(bot.name)}. The change waits until it closes.`;
  return (isFree(bot) && waitOf(bot.name)) || `It waits until ${shownName(bot.name)} is free.`;
}

function describe(change, time) {
  const colors = theme();
  const author = change.author_kind === "user" ? "You" : shownName(change.author);
  return div().text_size(12).text_color(colors.muted).child([author, shortTime(time), change.reason].filter(Boolean).join(" · "));
}

function line(id, title, details, button) {
  return h_flex()
    .id(id)
    .gap(16)
    .items_center()
    .child(v_flex().flex_1().min_w(0).gap(4).child(div().text_size(13).text_color(theme().foreground).child(title)).children(details))
    .when(Boolean(button), (element) => element.child(div().flex_none().child(button)));
}

export class ModelHistory {
  init() {
    this.open(null);
  }

  open(name) {
    this.name = name;
    this.changes = [];
    this.expanded = false;
    this.saving = false;
    this.pressedAt = 0;
    this.error = null;
    this.readError = null;
  }

  async refresh(cx) {
    const name = this.name;
    const before = JSON.stringify([this.changes, this.readError]);
    const { changes, readError } = await this.read(name);
    if (this.name !== name) return;
    Object.assign(this, { changes, readError });
    if (JSON.stringify([changes, readError]) !== before) cx.notify();
  }

  async read(name) {
    try {
      return { changes: await readChanges(name), readError: null };
    } catch (error) {
      return { changes: this.changes, readError: `Couldn't read the changes of model: ${error.message}` };
    }
  }

  press(work, cx) {
    if (this.saving || Date.now() - this.pressedAt < timeBetweenClicks) return;
    const name = this.name;
    this.saving = true;
    this.pressedAt = Date.now();
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const problem = await work().catch((error) => error.message);
      if (this.name !== name) return;
      this.error = problem;
      await this.refresh(cx);
      this.saving = false;
      cx.notify();
    });
  }

  waiting(change, bot) {
    const progress = div().text_size(12).text_color(theme().muted).child(progressOf(change, bot));
    const cancel = change.state === "waiting" ? choiceButton("cancel-model-change", "Cancel", false, (cx) => this.press(() => cancelChange(change), cx)) : null;
    const way = change.state === "waiting" && isFree(bot) ? wayToContinue(bot.name) : null;
    const open = change.state === "waiting" && (bot.hidesBox || (isFree(bot) && waitsForUser(bot.name))) ? choiceButton("open-terminal", "Open terminal", false, () => openTerminalOf(bot.name)) : null;
    const buttons = h_flex().gap(8).flex_wrap().children([open, way && choiceButton("continue-anyway", way.label, false, () => way.press())].filter(Boolean));
    const previous = change.state === "starting" ? change.previous_label : readChoice(bot.name, change.agent).label;
    return line("waiting-model-change", `${nameOf(previous)} to ${nameOf(change.label)}`, [describe(change, change.created_at), progress, ...(open ? [buttons] : [])], cancel);
  }

  ended(change, bot, last) {
    const colors = theme();
    const agent = change.agent === bot.agent ? "" : `${agentNames[change.agent] ?? change.agent} · `;
    const problem = change.problem ? [div().text_size(12).text_color(colors.blocked).child(`${shownName(bot.name)} didn't start: ${change.problem}`)] : [];
    const undo = change.id === last?.id ? choiceButton("undo-model-change", "Undo", false, (cx) => this.press(() => undoChange(change), cx)) : null;
    return line(`model-change-${change.id}`, `${agent}${nameOf(change.previous_label)} to ${nameOf(change.label)}`, [describe(change, change.ended_at), ...problem], undo);
  }

  render(bot) {
    const colors = theme();
    const ended = this.changes.filter(isEnded);
    const last = undoable(bot, this.changes);
    const shown = this.expanded ? ended : ended.slice(0, changesShown);
    const problem = this.error ?? this.readError;
    return v_flex()
      .id("model-history")
      .gap(10)
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child("Changes of model"))
      .children(this.changes.filter((change) => !isEnded(change)).map((change) => this.waiting(change, bot)))
      .children(shown.map((change) => this.ended(change, bot, last)))
      .when(!this.changes.length && !problem, (element) => element.child(div().text_size(13).text_color(colors.dim).child("None")))
      .when(shown.length < ended.length, (element) => element.child(h_flex().child(quietButton("more-model-changes", "Show more", (cx) => {
        this.expanded = true;
        cx.notify();
      }))))
      .when(Boolean(problem), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(problem ?? "")));
  }
}
