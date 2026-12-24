import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { avatar } from "./avatar.js";
import { theme } from "./drawing.js";
import { worksIn } from "./places.js";
import { noteFor, openTask, shortened, stateLabel, waitsNote } from "./board.js";
import { withKey } from "./card-keys.js";
import { markdown } from "./pieces.js";
import { columnOf } from "./tasks.js";
import { oncePerBot, readBot } from "./team.js";
import { shownName } from "./names.js";

const longestNote = 300;
const tallestReason = 120;

function section(label, content) {
  return v_flex()
    .flex_none()
    .gap(6)
    .child(div().text_size(12).text_color(theme().muted).child(label))
    .child(content);
}

function answerLabel({ state, unfinished_answer }) {
  if (unfinished_answer) return "Answer, not finished";
  return state === "done" ? "Final answer" : "Earlier answer";
}

function line({ id, index, bot, title, facts, alert, card = null }) {
  const colors = theme();
  return h_flex()
    .id(id)
    .flex_none()
    .px(10)
    .py(8)
    .gap(10)
    .items_start()
    .rounded(9)
    .border(1)
    .border_color(colors.border)
    .child(div().w(16).flex_none().text_size(12).text_color(colors.dim).child(String(index + 1)))
    .child(avatar(bot, 18, undefined, card !== null && worksIn(bot, { card })))
    .child(v_flex()
      .flex_1()
      .min_w(0)
      .gap(2)
      .child(div().text_size(13).text_color(colors.foreground).child(title))
      .child(div().text_size(12).text_color(alert ? colors.blocked : colors.muted).child(facts.filter(Boolean).join(" · "))));
}

function taskLine(task, index, botOf) {
  const bot = botOf(task.bot);
  const note = task.state !== "done" && task.waits_for.length ? waitsNote(task) : noteFor(task, bot);
  return line({ id: `part-${task.id}`, index, bot, card: task.id, title: withKey(task, task.title), facts: [shownName(bot.name), stateLabel(task, bot), note && shortened(note, longestNote)], alert: columnOf(task, bot) === "attention" })
    .role("button")
    .cursor_pointer()
    .hover((style) => style.bg(theme().hover))
    .on_click(() => openTask(task.id));
}

function plannedLine(planned, index, botOf) {
  return line({ id: `planned-${index}`, index, bot: botOf(planned.bot), title: planned.title, facts: [shownName(planned.bot), planned.done_when && `Done when: ${planned.done_when}`], alert: false });
}

function status(epic, lead, buttons) {
  const colors = theme();
  const progress = epic.parts > 0 ? `${epic.parts_done} of ${epic.parts} done` : null;
  const note = noteFor(epic, lead);
  return v_flex()
    .flex_none()
    .gap(10)
    .child(h_flex()
      .gap(8)
      .items_center()
      .child(avatar(lead, 22, undefined, worksIn(lead, { card: epic.id })))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(colors.muted).child(`Lead: ${shownName(lead.name)}`))
      .child(div().flex_none().text_size(12).text_color(colors.muted).child([stateLabel(epic, lead), progress].filter(Boolean).join(" · "))))
    .when(Boolean(note), (element) => element.child(div().id("epic-reason").flex_none().max_h(tallestReason).overflow_y_scroll().text_size(12).text_color(columnOf(epic, lead) === "attention" ? colors.blocked : colors.muted).child(note ?? "")))
    .when(buttons.length > 0, (element) => element.child(h_flex().flex_wrap().gap(6).children(buttons)));
}

function tasksSections({ plan }, tasks) {
  const botOf = oncePerBot();
  const lines = (items, lineOf) => v_flex().gap(6).children(items.map((item, index) => lineOf(item, index, botOf)));
  if (!plan && !tasks.length) return [section("Tasks", div().text_size(12).text_color(theme().dim).child("No tasks yet"))];
  return [
    ...(plan ? [section("Plan to review", lines(plan, plannedLine))] : []),
    ...(tasks.length ? [section("Tasks", lines(tasks, taskLine))] : []),
  ];
}

export function epicOverview({ epic, texts, tasks, buttons, subagents }) {
  const answer = texts.unfinished_answer || texts.reply;
  const paragraph = (text) => div().min_w(0).text_size(13).text_color(theme().foreground).child(text);
  return v_flex()
    .flex_1()
    .min_h(0)
    .gap(14)
    .child(status(epic, readBot(epic.bot), buttons))
    .child(v_flex()
      .id("epic-content")
      .flex_1()
      .min_h(0)
      .gap(16)
      .overflow_y_scroll()
      .when(Boolean(answer), (element) => element.child(section(answerLabel(texts), markdown(`epic-answer-${epic.id}`, answer))))
      .when(Boolean(texts.details), (element) => element.child(section("Objective", paragraph(texts.details))))
      .when(Boolean(texts.done_when), (element) => element.child(section("Done when", paragraph(texts.done_when))))
      .children(tasksSections(epic, tasks))
      .children(subagents));
}
