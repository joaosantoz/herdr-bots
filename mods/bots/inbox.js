import { div, svg } from "gpui-kit";
import { ScrollHandle, TextareaState, h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { answerDraft, keepDraft, readDraft, saveDraft, timesForgotten } from "./drafts.js";
import { avatar } from "./avatar.js";
import { endCall } from "./calls.js";
import { theme } from "./drawing.js";
import { clearFinished, unseenOf } from "./finished-marks.js";
import { actionButton, actionsFor, ageOf, noteFor, openTask, shortened, stopAction } from "./board.js";
import { withKey } from "./card-keys.js";
import { plainPreview } from "./plain-text.js";
import { centered, choiceButton, messageField, notice, roundButton, solidButton, submittedText, restoreText } from "./pieces.js";
import { openPlan } from "./plan-dialog.js";
import { questionCard, unknownNotice } from "./question-card.js";
import { markOf } from "./questions.js";
import { answersFor, whatHappens } from "./returning-view.js";
import { RequestViews } from "./request-view.js";
import { chooseFound } from "./found.js";
import { changeDelivery } from "./rooms.js";
import { RowWindow } from "./row-window.js";
import { hiddenNotice, oncePerBot, openTerminalOf, selectBot, selectRoom, startBot } from "./team.js";
import { closeInbox, isInboxOpen, showView } from "./views.js";
import { Waiting } from "./waiting.js";
import { shownName } from "./names.js";

const longestCall = 600;
const usualItem = 130;
const itemGap = 14;
const spaceAbove = 4;

async function retryAnswer(answer) {
  try {
    await changeDelivery(answer.id, "waiting");
  } catch (error) {
    notify({ title: `Couldn't ask ${shownName(answer.bot)} again`, body: error.message, level: "error" });
  }
}

function answerActions(answer, bot) {
  const retry = { id: "retry", label: "Try again", main: bot.status !== "offline", press: () => retryAnswer(answer) };
  if (bot.status !== "offline") return [retry];
  return [{ id: "start-bot", label: `Start ${shownName(bot.name)}`, main: true, press: () => startBot(bot) }, retry];
}

function card(item, { origin, title, text, note, actions, open }) {
  const colors = theme();
  return v_flex()
    .id(item.id)
    .w_full()
    .p(14)
    .gap(8)
    .rounded(16)
    .bg(colors.raised)
    .cursor_pointer()
    .hover((style) => style.bg(colors.hover))
    .on_click(() => open())
    .when(Boolean(origin), (element) => element.child(div().min_w(0).text_size(11).text_color(colors.dim).child(origin ?? "")))
    .child(h_flex()
      .gap(8)
      .items_center()
      .child(avatar(item.bot, 22))
      .child(div().flex_1().min_w(0).text_size(13).font_semibold().text_color(colors.foreground).child(title))
      .child(div().flex_none().text_size(11).text_color(colors.dim).child(ageOf(item.since))))
    .when(Boolean(text), (element) => element.child(div().min_w(0).text_size(12).text_color(colors.muted).child(text ?? "")))
    .when(Boolean(note), (element) => element.child(div().min_w(0).text_size(12).text_color(colors.blocked).child(note ?? "")))
    .child(h_flex().flex_wrap().gap(6).children(actions.map(actionButton)));
}

function taskCard(item) {
  const { task, bot } = item;
  const plan = task.plan?.map((part) => `${shownName(part.bot)}: ${part.title}`).join("\n");
  const answer = task.unfinished_answer && shortened(plainPreview(task.unfinished_answer), 110);
  return card(item, { origin: withKey(task, task.is_epic ? "Epic" : task.parent), title: shortened(task.title, 120), text: plan ?? answer, note: shortened(noteFor(task, bot) ?? "", 200), actions: actionsFor(task, bot), open: () => (task.plan ? openPlan(task) : openTask(task.id)) });
}

function answerCard(item) {
  const { answer, bot } = item;
  return card(item, {
    title: `${shownName(bot.name)} didn't answer in ${answer.room}`,
    text: shortened(plainPreview(answer.sender ? `${shownName(answer.sender)}: ${answer.text}` : answer.text), 110),
    note: bot.status === "offline" ? `${shownName(bot.name)} is offline` : null,
    actions: answerActions(answer, bot),
    open: () => selectRoom(answer.room),
  });
}

const callOpeners = {
  chat: ({ bot, message, since }) => {
    chooseFound(bot, { id: message, time: since });
    selectBot(bot);
  },
  room: ({ target, message, since }) => {
    chooseFound(`#${target}`, { id: message, time: since });
    selectRoom(target);
  },
  card: ({ target }) => {
    showView("board");
    openTask(Number(target));
  },
};

const placeOfCall = { chat: () => null, room: ({ target }) => `Room ${target}`, card: ({ card: label }) => label };

async function finishCall({ id, bot }) {
  try {
    await endCall(id);
  } catch (error) {
    notify({ title: `Couldn't take the call of ${shownName(bot)} off the Inbox`, body: error.message, level: "error" });
  }
}

const callCard = (item) => card(item, {
  origin: placeOfCall[item.call.place](item.call),
  title: `${shownName(item.bot.name)} needs you`,
  text: shortened(plainPreview(item.call.text, longestCall + 1), longestCall),
  actions: [
    { id: `open-call-${item.call.id}`, label: "Open", main: true, press: () => callOpeners[item.call.place](item.call) },
    { id: `done-call-${item.call.id}`, label: "Done", press: () => finishCall(item.call) },
  ],
  open: () => callOpeners[item.call.place](item.call),
});

const returnedCard = (item) => card(item, {
  title: `Is ${shownName(item.bot.name)} the same bot or a new one?`,
  text: whatHappens,
  actions: answersFor(item.bot.name),
  open: () => selectBot(item.bot.name),
});

function finishedHeader({ listed }) {
  const colors = theme();
  return h_flex()
    .id("finished-header")
    .pt(8)
    .items_center()
    .justify_between()
    .child(div().text_size(13).font_semibold().text_color(colors.muted).child("Finished"))
    .child(choiceButton("clear-finished", "Clear", false, () => clearFinished(listed)));
}

function finishedCard(item) {
  const { task, bot, isMoved } = item;
  const colors = theme();
  const result = isMoved ? "" : plainPreview((task.reply ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "")).replace(/\s+/g, " ").trim();
  return v_flex()
    .id(item.id)
    .w_full()
    .p(14)
    .gap(8)
    .rounded(16)
    .bg(colors.raised)
    .cursor_pointer()
    .hover((style) => style.bg(colors.hover))
    .on_click(() => openTask(task.id))
    .child(h_flex()
      .gap(8)
      .items_center()
      .child(avatar(bot, 22))
      .child(div().flex_1().min_w(0).text_size(13).font_semibold().text_color(colors.foreground).child(shortened(task.title, 120)))
      .child(div().flex_none().text_size(11).text_color(colors.dim).child(ageOf(item.since))))
    .child(div().min_w(0).text_size(11).text_color(colors.dim).child(withKey(task, isMoved ? `Moved to Done by ${shownName(bot.name)}` : shownName(bot.name))))
    .when(Boolean(result), (element) => element.child(div().min_w(0).truncate().text_size(12).text_color(colors.muted).child(result)));
}

function withFinished(waiting, finished) {
  const botOf = oncePerBot();
  const listed = unseenOf(finished).map((item) => ({ ...item, bot: botOf(item.bot.name) }));
  if (!listed.length) return waiting;
  return [...waiting, { kind: "finished-header", id: "finished-header", listed }, ...listed];
}

function heldTask(task) {
  const colors = theme();
  return h_flex()
    .id(`held-${task.id}`)
    .px(14)
    .gap(10)
    .items_center()
    .child(div()
      .id("title")
      .flex_1()
      .min_w(0)
      .truncate()
      .text_size(12)
      .text_color(colors.muted)
      .cursor_pointer()
      .tooltip("Open the task")
      .hover((style) => style.text_color(colors.foreground))
      .on_click(() => openTask(task.id))
      .child(withKey(task, task.title)))
    .child(actionButton(stopAction(task)));
}

export class Inbox {
  init(cx, questions) {
    this.questions = questions;
    this.requests = new RequestViews();
    this.waiting = new Waiting();
    this.fields = {};
    this.marks = {};
    this.scroll = ScrollHandle.new();
    this.rows = new RowWindow(this.scroll, () => usualItem, { gap: itemGap, top: spaceAbove });
    cx.timer.every(60000, (cx) => {
      if (isInboxOpen()) cx.notify();
    });
  }

  openField(name, cx) {
    const field = TextareaState.new({ placeholder: "Type another answer", rows: 1 });
    field.set_auto_grow(1, 8);
    field.on("submit", (event, cx) => {
      if (!event.shift) this.write(name, submittedText(field), cx);
    });
    field.on("change", (_event, cx) => {
      keepDraft(answerDraft(name), field.value() ? { question: this.marks[name], text: field.value() } : null);
      cx.notify();
    });
    this.fields[name] = field;
    this.marks[name] = this.askedMark(name);
    restoreText(field, this.keptAnswer(name));
    field.focus();
    cx.notify();
  }

  write(name, text, cx) {
    const item = this.waiting.items().find((candidate) => candidate.kind === "question" && candidate.bot.name === name);
    const option = item ? this.questions.freeOption(item.bot) : -1;
    const question = this.marks[name];
    if (!text || option < 0 || question !== this.askedMark(name)) return;
    const times = timesForgotten(answerDraft(name));
    this.fields[name].set_value("");
    saveDraft(answerDraft(name), null);
    this.questions.answer(item.bot, this.questions.asked(item.bot), option, text, cx, () => {
      if (timesForgotten(answerDraft(name)) === times) this.bringBack(name, question, text);
    });
    cx.notify();
  }

  bringBack(name, question, text) {
    const newer = readDraft(answerDraft(name));
    const draft = { question, text: newer ? `${text}\n${newer.text}` : text };
    saveDraft(answerDraft(name), draft);
    if (this.fields[name] && this.marks[name] === question) restoreText(this.fields[name], draft.text);
  }

  questionItem({ bot, tasks }, cx) {
    const question = this.withKeptAnswer(bot.name, this.questions.follow(bot, cx));
    const open = () => selectBot(bot.name);
    if (bot.hidesBox) return v_flex().gap(8).child(notice(hiddenNotice(bot.name), solidButton(`terminal-${bot.name}`, "Open terminal").on_click(() => openTerminalOf(bot.name)))).children(tasks.map(heldTask));
    if (!question && this.questions.isUnknown(bot)) return v_flex().gap(8).child(notice(unknownNotice(bot.name), solidButton(`terminal-${bot.name}`, "Open terminal").on_click(() => openTerminalOf(bot.name)))).children(tasks.map(heldTask));
    if (!question) return v_flex().gap(8).child(notice(`${shownName(bot.name)} needs you`, solidButton(`open-${bot.name}`, "Open").on_click(open))).children(tasks.map(heldTask));
    const free = !question.isPartial && question.options.some((option) => option.free);
    return v_flex()
      .gap(8)
      .child(questionCard(bot, question, this.requests.look(bot.name, question, cx), { label: "Open conversation", press: open }, () => openTerminalOf(bot.name), (index, cx) => this.questions.answer(bot, question, index, null, cx)))
      .when(free || Boolean(this.otherAnswer(bot.name)), (element) => element.child(this.answerPart(bot, free)))
      .children(tasks.map(heldTask));
  }

  withKeptAnswer(name, question) {
    if (!question?.isPartial) return question;
    return { ...question, typed: this.keptAnswer(name) || question.typed };
  }

  askedMark(name) {
    return markOf(this.questions.asked({ name }));
  }

  keptAnswer(name) {
    const draft = readDraft(answerDraft(name));
    return draft?.question === this.askedMark(name) ? draft.text : "";
  }

  otherAnswer(name) {
    const draft = readDraft(answerDraft(name));
    return draft && draft.question !== this.askedMark(name) ? draft.text : "";
  }

  useHere(name, text, cx) {
    saveDraft(answerDraft(name), { question: this.askedMark(name), text });
    this.openField(name, cx);
  }

  discard(name, cx) {
    saveDraft(answerDraft(name), null);
    cx.notify();
  }

  otherAnswerNotice(name, text, free) {
    const colors = theme();
    return v_flex()
      .px(14)
      .gap(8)
      .child(div().text_size(12).text_color(colors.muted).child("You wrote this for another question:"))
      .child(div().min_w(0).text_size(13).text_color(colors.foreground).child(text))
      .child(h_flex()
        .flex_wrap()
        .gap(8)
        .when(free, (element) => element.child(choiceButton(`use-${name}`, "Use it here", false, (cx) => this.useHere(name, text, cx))))
        .child(choiceButton(`discard-${name}`, "Discard", false, (cx) => this.discard(name, cx))));
  }

  answerPart(bot, free) {
    const text = this.otherAnswer(bot.name);
    if (text) return this.otherAnswerNotice(bot.name, text, free);
    return free ? this.answerField(bot) : div();
  }

  isLeftOver(name) {
    if (this.marks[name] !== this.askedMark(name)) return true;
    return Boolean(this.fields[name]?.value()) && !readDraft(answerDraft(name));
  }

  answerField(bot) {
    if (this.isLeftOver(bot.name)) delete this.fields[bot.name];
    const field = this.fields[bot.name];
    if (!field) return h_flex().px(14).child(choiceButton(`write-${bot.name}`, this.keptAnswer(bot.name) ? "Continue your answer" : "Write an answer", false, (cx) => this.openField(bot.name, cx)));
    const text = field.value().trim();
    const enabled = this.questions.freeOption(bot) >= 0;
    return div().id(`field-${bot.name}`).child(messageField(field, enabled, roundButton("send", "Send", enabled && Boolean(text), (cx) => this.write(bot.name, text, cx))));
  }

  item(item, cx) {
    if (item.kind === "question") return this.questionItem(item, cx);
    if (item.kind === "call") return callCard(item);
    if (item.kind === "returned") return returnedCard(item);
    if (item.kind === "finished-header") return finishedHeader(item);
    if (item.kind === "finished") return finishedCard(item);
    return item.kind === "task" ? taskCard(item) : answerCard(item);
  }

  recover() {
    this.waiting.version = null;
  }

  empty() {
    const colors = theme();
    return v_flex()
      .flex_1()
      .items_center()
      .justify_center()
      .gap(14)
      .child(svg("mods/bots/art/inbox.svg").size(40).text_color(colors.dim))
      .child(div().text_size(13).text_color(colors.muted).child("Nothing waits for you"));
  }

  body(items, cx) {
    if (this.waiting.loaded && !items.length) return this.empty();
    this.rows.choose(items);
    return v_flex()
      .id("inbox-items")
      .flex_1()
      .min_h(0)
      .pb(4)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .on_scroll_wheel((_event, cx) => this.rows.followScroll(cx))
      .children(this.rows.draw((item) => centered(this.item(item, cx)), div().flex_none()));
  }

  render(cx) {
    const colors = theme();
    this.waiting.follow(cx);
    return v_flex()
      .size_full()
      .bg(colors.background)
      .child(h_flex()
        .h(52)
        .px(18)
        .flex_none()
        .items_center()
        .justify_between()
        .child(div().text_size(15).font_semibold().text_color(colors.foreground).child("Inbox"))
        .child(div()
          .id("close-inbox")
          .p(6)
          .rounded(8)
          .cursor_pointer()
          .role("button")
          .accessibility_label("Close the Inbox")
          .tooltip("Close")
          .hover((style) => style.bg(colors.hover))
          .on_click(closeInbox)
          .child(svg("mods/workspace-chrome/x.svg").size(14).text_color(colors.muted))))
      .when(Boolean(this.waiting.error), (element) => element.child(div().px(18).pb(8).flex_none().text_size(12).text_color(colors.blocked).child(this.waiting.error ?? "")))
      .child(this.body(withFinished(this.waiting.items(), [...this.waiting.finished, ...this.waiting.moved]), cx));
  }
}
