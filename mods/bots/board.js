import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, notify, openOverlay, props, settings, shared, window } from "herdr";
import { avatar } from "./avatar.js";
import { theme } from "./drawing.js";
import { markSeen } from "./finished-marks.js";
import { worksIn } from "./places.js";
import { chooseBot, chooseEpic, chooseValue, emptyMessage, filtered, showEverything } from "./board-filter.js";
import { CardDrag, dropLine } from "./board-drag.js";
import { BoardWindow } from "./board-window.js";
import { cardFields, marksOf } from "./card-fields.js";
import { inNameOrder } from "./categories.js";
import { withKey } from "./card-keys.js";
import { delegateTask } from "./delegations.js";
import { fittingHeight } from "./dialog-height.js";
import { epicsRow } from "./epics-row.js";
import { nameWithTag } from "./group-view.js";
import { isPaused } from "./pause.js";
import { choiceButton, quietButton, solidButton } from "./pieces.js";
import { openPlan } from "./plan-dialog.js";
import { beginningOf } from "./requests.js";
import { askAgain, forgetAsked, isAsked } from "./second-press.js";
import { runningNote } from "./subagents-view.js";
import { isChecking } from "./task-check.js";
import { labelOfColumn } from "./task-history.js";
import { columnOf, mostCheckReturns, isHeld, moveTask, opensBot, readTasks, startTask, stopTask, tasksVersion } from "./tasks.js";
import { isFree, oncePerBot, openTerminalOf, selectBot, startBot } from "./team.js";
import { inboxButton, isShown } from "./views.js";
import { ignoredStopOfTask, stopNotice, waysToStop } from "./stops.js";
import { checkWaitOf, waitOf, waitsForText, waitsForUser, wayToContinue } from "./waits.js";
import { shownName } from "./names.js";

const widthForColumns = 940;
const cardsShown = 40;
const titleLines = 2;
const titleLineHeight = 18;
const widthOfCharacter = 8;
const longestUnmeasuredTitle = 120;
const boardPadding = 36;
const cardPadding = 26;
const columnGap = 14;
const manyAttempts = 3;
const retryInterval = 500;
const quickTries = 3;
const longestPause = 120;
export const columns = [
  { id: "backlog", empty: "Nothing in the backlog" },
  { id: "todo", empty: "Nothing to do" },
  { id: "doing", empty: "Nothing in progress" },
  { id: "attention", empty: "Nothing needs you" },
  { id: "done", empty: "Nothing done yet" },
];
const epicOrder = ["attention", "doing", "todo", "done"];

export const stateLabel = (task, bot) => labelOfColumn(columnOf(task, bot));

export const hasOrder = (column) => ["backlog", "todo"].includes(column);

const inPlace = (column, found) => (hasOrder(column) ? found.toSorted((first, second) => first.task.position - second.task.position) : found);

export function groupsOf(tasks, botOf = oncePerBot()) {
  const placed = tasks.map((task) => ({ task, bot: botOf(task.bot) }));
  return columns.map((column) => ({ column, found: inPlace(column.id, placed.filter(({ task, bot }) => columnOf(task, bot) === column.id)) }));
}

const isNotStarted = (task) => hasOrder(task.state);

export function ageOf(time) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(time)) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

export function shortened(text, limit) {
  const start = beginningOf(text, limit);
  return start.length < text.trimEnd().length ? `${start}…` : start;
}

const troubles = { failed: "didn't finish", stopped: "was stopped" };

function noteForParts({ plan, trouble }) {
  if (plan) return "Plan ready to review";
  if (trouble?.unfinished) return `${trouble.unfinished}: ${trouble.title}`;
  if (trouble) return `${shownName(trouble.bot)} ${troubles[trouble.state] ?? "has to start"}: ${trouble.title}`;
  return "Waiting for its tasks";
}

function noteForFailure({ failed_attempts, problem }) {
  return failed_attempts < manyAttempts ? problem : `${failed_attempts} attempts in a row without done. ${problem}`;
}

export const waitsNote = (task) => `Waits for ${task.waits_for.map((needed) => needed.title).join(", ")}`;

export const isGone = (name) => Boolean(shared("bots.agents")) && !Object.hasOwn(shared("bots.agents"), name);

const lacksBot = (task, bot) => isGone(bot.name) && (isNotStarted(task) || (task.state === "doing" && ["waiting", "failed"].includes(task.run_state)));

export function noteFor(task, bot) {
  if (lacksBot(task, bot)) return `${shownName(bot.name)} no longer exists`;
  if (task.skill_problem) return task.skill_problem;
  if (ignoredStopOfTask(bot, task)) return stopNotice(bot.name);
  if (task.state !== "doing") return null;
  if (task.run_state === "planned") return noteForParts(task);
  if (task.run_state === "failed") return noteForFailure(task);
  if (task.run_state === "stopping") return "Stopping";
  if (isHeld(task)) return waitsNote(task);
  if (bot.status === "unknown") return `Waits for you to say if ${shownName(bot.name)} is the same bot`;
  if (bot.status === "offline" && !opensBot(task)) return `${shownName(bot.name)} is offline`;
  if (bot.status === "blocked") return `${shownName(bot.name)} needs you`;
  if (task.run_state === "waiting" && isPaused()) return "Paused. It is sent when you continue";
  if (bot.status === "offline") return checkWaitOf(bot.name) ?? `Starting ${shownName(bot.name)}`;
  const fixing = task.check_return ? `The check failed, trying again (${task.check_return} of ${mostCheckReturns}). ` : "";
  if (task.run_state === "sent" && isFree(bot) && !isChecking(task.id) && waitsForText(bot.name)) return waitOf(bot.name);
  if (task.run_state === "waiting") return `${fixing}${(isFree(bot) && waitOf(bot.name)) || `Waiting for ${shownName(bot.name)}`}`;
  return isChecking(task.id) ? "Running the check" : `${fixing}${bot.action ?? "Working"}`;
}

const longestEpicNote = 300;

function epicState(epic, botOf) {
  const lead = botOf(epic.bot);
  const column = columnOf(epic, lead);
  return { epic, lead, column, note: shortened(noteFor(epic, lead) ?? stateLabel(epic, lead), longestEpicNote), alert: column === "attention" || lacksBot(epic, lead) || Boolean(epic.skill_problem) };
}

export const epicsInOrder = (epics, botOf = oncePerBot()) => epics.map((epic) => epicState(epic, botOf)).sort((first, second) => epicOrder.indexOf(first.column) - epicOrder.indexOf(second.column));

const openDialog = (values) => openOverlay({ mod: "bots", kind: "dialog", width: 520, height: fittingHeight(600), props: { part: "task", ...values, botsRoot: props()?.botsRoot } });

export const openTask = (id, showRequest = false) => {
  markSeen(id);
  return openDialog({ task: id, showRequest });
};

const editTask = (id) => openDialog({ task: id, edit: true });

function waysToBegin(task, start) {
  const plan = { id: "plan", label: "Plan", main: true, press: () => delegateTask(task.id) };
  if (!task.is_epic) return [start("Start")];
  if (task.purpose === "final" && task.run_state !== "answered") return [start("Write the result"), { ...plan, main: false }];
  return [plan];
}

export const stopAction = (task) => ({ id: "stop", label: "Stop", confirms: task.is_epic ? `stop-${task.id}` : null, press: () => stopTask(task.id) });

const waysToContinue = (bot) => [wayToContinue(bot.name)].filter(Boolean).map((way) => ({ ...way, id: "continue-anyway" }));

export function actionsFor(task, bot) {
  const start = (label) => ({ id: "start", label, main: true, press: () => startTask(task.id, task.state) });
  const stop = stopAction(task);
  const move = (label, to) => ({ id: `move-${to}`, label, press: () => moveTask(task.id, task.state, to) });
  const chooseOther = { id: "choose-bot", label: task.is_epic ? "Choose lead" : "Choose bot", main: true, press: () => editTask(task.id) };
  const chooseSkill = { id: "choose-skill", label: "Choose skill", main: true, press: () => editTask(task.id) };
  const otherColumn = task.state === "backlog" ? move("Move to To do", "todo") : move("Move to Backlog", "backlog");
  const place = isNotStarted(task) && !task.is_epic ? [otherColumn] : [];
  const sendBack = { id: "send-back", label: "Send back", press: () => openTask(task.id) };
  if (lacksBot(task, bot) && task.run_state === "waiting") return [chooseOther, stop];
  if (lacksBot(task, bot)) return [chooseOther, ...place, move("Mark done", "done"), ...(task.state === "doing" ? [move("Move to To do", "todo")] : [])];
  if (task.skill_problem && task.run_state === "waiting") return [chooseSkill, stop];
  if (task.skill_problem) return [chooseSkill, ...place, move("Mark done", "done")];
  if (isNotStarted(task) && ignoredStopOfTask(bot, task)) return [...waysToStop(bot.name).map((way, index) => ({ ...way, main: index === 0 })), ...place, move("Mark done", "done")];
  if (isNotStarted(task)) return [...waysToBegin(task, start), ...place, move("Mark done", "done")];
  if (task.state === "done") return [sendBack, move("Move to To do", "todo")];
  if (task.run_state === "failed") return [start("Try again"), ...(task.unfinished_answer ? [sendBack] : []), move("Mark done", "done"), move("Move to To do", "todo")];
  if (task.run_state === "stopping") return [];
  if (task.plan) return [{ id: "review-plan", label: "Review", main: true, press: () => openPlan(task) }, { ...stop, label: "Discard", confirms: `discard-${task.id}-${task.round}` }];
  if (task.run_state === "planned" || isHeld(task)) return [stop];
  if (bot.status === "blocked") return [{ id: "open", label: "Open", main: true, press: () => selectBot(bot.name) }, stop];
  if (bot.status === "offline" && !opensBot(task)) return [{ id: "start-bot", label: `Start ${shownName(bot.name)}`, main: true, press: () => startBot(bot) }, stop];
  if (isFree(bot) && !isChecking(task.id) && waitsForUser(bot.name)) return [{ id: "open-terminal", label: "Open terminal", main: true, press: () => openTerminalOf(bot.name) }, ...waysToContinue(bot), stop];
  return [stop];
}

async function perform(action, cx) {
  try {
    await action.press(cx);
  } catch (error) {
    notify({ title: "Couldn't change the task", body: error.message, level: "error" });
  }
}

function pressed(action, cx) {
  if (action.confirms && !isAsked(action.confirms)) {
    askAgain(action.confirms, cx);
    return;
  }
  forgetAsked();
  cx.spawn((cx) => perform(action, cx));
}

export function actionButton(action) {
  const colors = theme();
  const asks = Boolean(action.confirms) && isAsked(action.confirms);
  const color = action.main ? colors.foreground : colors.muted;
  return div()
    .id(action.id)
    .px(10)
    .py(4)
    .flex_none()
    .rounded(7)
    .border(1)
    .border_color(action.main ? colors.foreground : colors.border)
    .text_size(12)
    .text_color(asks ? colors.blocked : color)
    .role("button")
    .cursor_pointer()
    .hover((style) => style.bg(colors.hover).text_color(asks ? colors.blocked : colors.foreground))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((event, cx) => {
      cx.stop_propagation();
      if (event.click_count < 2) pressed(action, cx);
    })
    .child(asks ? action.asks ?? `Press again to ${action.label.toLowerCase()}` : action.label);
}

export class Board {
  init(cx) {
    this.tasks = [];
    this.version = null;
    this.loaded = false;
    this.error = null;
    this.width = 0;
    this.column = "todo";
    this.shown = {};
    this.unfinished = false;
    this.recovered();
    this.drag = new CardDrag();
    this.drag.init(columns.map((column) => column.id), (column) => {
      this.column = column;
    });
    this.window = new BoardWindow(this.drag.scrolls);
    cx.timer.every(60000, (cx) => {
      if (isShown("board")) cx.notify();
    });
    cx.timer.every(retryInterval, (cx) => this.tryAgain(cx));
  }

  tryAgain(cx) {
    if (!isShown("board") || window()?.visible === false || !(this.unfinished || this.window.isAnyBehind())) return;
    if (this.unfinished && this.pause > 0) {
      this.pause -= 1;
      if (this.failures >= quickTries && !this.saysWhy) cx.notify();
      return;
    }
    if (this.unfinished) this.countFailure();
    cx.notify();
  }

  countFailure() {
    this.failures += 1;
    this.pause = Math.min(2 ** Math.max(0, this.failures - quickTries), longestPause) - 1;
    this.isTrying = true;
    if (this.failures <= quickTries || !this.loaded) this.version = null;
  }

  recovered() {
    this.failures = 0;
    this.pause = 0;
    this.isTrying = false;
    this.saysWhy = false;
    this.reason = null;
  }

  retry(cx) {
    this.recovered();
    this.version = null;
    cx.notify();
  }

  broken() {
    this.saysWhy = true;
    const colors = theme();
    return v_flex()
      .id("board")
      .size_full()
      .p(18)
      .gap(14)
      .items_start()
      .bg(colors.background)
      .child(div().text_size(15).font_semibold().text_color(colors.foreground).child("Board"))
      .child(div().text_size(13).text_color(colors.foreground).child("Couldn't draw the board"))
      .child(div().id("broken-reason").w_full().min_h(0).overflow_y_scroll().text_size(12).text_color(colors.blocked).child(this.reason ?? "Herdr stopped the drawing before it finished"))
      .child(solidButton("retry-board", "Try again").on_click((_event, cx) => this.retry(cx)));
  }

  follow(cx) {
    if (checking() || this.version === tasksVersion()) return;
    this.version = tasksVersion();
    const version = this.version;
    cx.spawn(async (cx) => {
      try {
        const tasks = await readTasks();
        if (this.version !== version) return;
        this.tasks = tasks;
        this.loaded = true;
        this.error = null;
      } catch (error) {
        this.error = `Couldn't read the tasks: ${error.message}`;
      }
      cx.notify();
    });
  }

  botLine(task, bot) {
    const colors = theme();
    return h_flex()
      .gap(8)
      .items_center()
      .child(h_flex()
        .id("bot")
        .flex_1()
        .min_w(0)
        .gap(8)
        .items_center()
        .text_color(colors.muted)
        .cursor_pointer()
        .tooltip("Open the conversation")
        .hover((style) => style.text_color(colors.foreground))
        .on_click((_event, cx) => {
          cx.stop_propagation();
          if (!this.drag.moved) selectBot(bot.name);
        })
        .child(avatar(bot, 22, undefined, worksIn(bot, { card: task.id })))
        .child(nameWithTag(bot.name, div().min_w(0).truncate().text_size(12).child(shownName(bot.name)))))
      .child(div().flex_none().text_size(11).text_color(colors.dim).child(ageOf(task.time)));
  }

  longestTitle() {
    if (!this.width) return longestUnmeasuredTitle;
    const count = this.width >= widthForColumns ? columns.length : 1;
    const width = (this.width - boardPadding - columnGap * (count - 1)) / count - cardPadding;
    return titleLines * Math.max(1, Math.floor(width / widthOfCharacter));
  }

  space(task, column, index, last) {
    return div()
      .id(`task-${task.id}`)
      .flex_none()
      .h(this.window.heightOf(task.id))
      .on_mouse_move((event) => this.drag.overCard(column, task.id, index, last, event));
  }

  card(task, bot, column, index, last) {
    const colors = theme();
    const note = noteFor(task, bot);
    const actions = actionsFor(task, bot);
    const running = runningNote(task, bot);
    const line = this.drag.lineOn(column, task.id);
    const origin = withKey(task, [...marksOf(task), task.parent].filter(Boolean).join(" · "));
    return v_flex()
      .relative()
      .id(`task-${task.id}`)
      .w_full()
      .flex_none()
      .p(12)
      .gap(8)
      .rounded(12)
      .border(1)
      .border_color(colors.border)
      .bg(colors.surface)
      .cursor_pointer()
      .hover((style) => style.bg(colors.raised))
      .when(this.drag.isDragging(task.id), (element) => element.opacity(0.4))
      .on_size_change((size) => this.window.measure(task.id, size))
      .on_mouse_down("left", () => this.drag.press(task, bot))
      .on_mouse_move((event) => this.drag.overCard(column, task.id, index, last, event))
      .on_click(() => {
        if (!this.drag.moved) openTask(task.id);
      })
      .when(Boolean(line), (element) => element.child(dropLine(line)))
      .when(Boolean(origin), (element) => element.child(div().min_w(0).truncate().text_size(11).text_color(colors.dim).child(origin)))
      .child(div().id("title").min_w(0).max_h(titleLines * titleLineHeight).overflow_hidden().line_height(`${titleLineHeight}px`).text_size(13).font_semibold().text_color(colors.foreground).child(shortened(task.title, this.longestTitle())))
      .child(this.botLine(task, bot))
      .when(Boolean(note), (element) => element.child(div().min_w(0).text_size(12).text_color(column === "attention" || task.skill_problem ? colors.blocked : colors.muted).child(shortened(note ?? "", 90))))
      .when(Boolean(running), (element) => element.child(div().text_size(11).text_color(colors.dim).child(running ?? "")))
      .when(actions.length > 0, (element) => element.child(h_flex().flex_wrap().gap(6).children(actions.map(actionButton))));
  }

  cards(column, found) {
    const colors = theme();
    const limit = this.shown[column.id] ?? cardsShown;
    const message = this.loaded && !found.length ? column.empty : null;
    const shown = found.slice(0, limit);
    const near = this.window.choose(column.id, shown.map(({ task }) => task.id));
    return v_flex()
      .id(`cards-${column.id}`)
      .flex_1()
      .min_h(0)
      .gap(8)
      .pb(18)
      .overflow_y_scroll()
      .track_scroll(this.drag.scrolls[column.id])
      .on_scroll_wheel((_event, cx) => {
        if (this.window.isBehind(column.id)) cx.notify();
      })
      .children(shown.map(({ task, bot }, index) => (near.includes(task.id) ? this.card(task, bot, column.id, index, shown.length - 1) : this.space(task, column.id, index, shown.length - 1))))
      .when(found.length > limit, (element) => element.child(div()
        .id("show-more")
        .flex_none()
        .py(6)
        .text_center()
        .text_size(12)
        .text_color(colors.muted)
        .cursor_pointer()
        .hover((style) => style.text_color(colors.foreground))
        .on_click((_event, cx) => {
          this.shown[column.id] = limit + cardsShown;
          cx.notify();
        })
        .child("Show more")))
      .when(Boolean(message), (element) => element.child(div().py(6).text_size(12).text_color(colors.dim).child(message ?? "")));
  }

  heading(column, count, selected) {
    const colors = theme();
    const alert = column.id === "attention" && count > 0;
    return h_flex()
      .flex_none()
      .gap(6)
      .items_center()
      .text_size(12)
      .child(div().font_semibold().text_color(selected ? colors.foreground : colors.muted).child(labelOfColumn(column.id)))
      .child(div().text_color(alert ? colors.blocked : colors.dim).child(String(count)));
  }

  tab({ column, found }) {
    const colors = theme();
    const selected = column.id === this.column;
    return div()
      .id(`column-${column.id}`)
      .px(9)
      .py(6)
      .flex_none()
      .rounded(8)
      .role("button")
      .cursor_pointer()
      .when(selected, (element) => element.bg(colors.selected))
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => this.showColumn(column.id, cx))
      .on_mouse_move((event, cx) => this.dragOverTab(column.id, found, event, cx))
      .child(this.heading(column, found.length, selected));
  }

  lastShown(column, found) {
    return found.slice(0, this.shown[column] ?? cardsShown).at(-1)?.task.id ?? null;
  }

  dragOverTab(column, found, event, cx) {
    if (!this.drag.isActive()) return;
    this.drag.overColumn(column, this.lastShown(column, found), event);
    if (this.column !== column) this.showColumn(column, cx);
  }

  drop(cx) {
    this.drag.drop((column) => this.groups().find((group) => group.column.id === column).found.map(({ task }) => task.id), cx);
  }

  showColumn(id, cx) {
    this.column = id;
    cx.notify();
  }

  allColumns(groups) {
    return h_flex()
      .flex_1()
      .min_h(0)
      .px(18)
      .gap(columnGap)
      .items_stretch()
      .children(groups.map(({ column, found }) => v_flex()
        .flex_1()
        .min_w(0)
        .h_full()
        .gap(10)
        .id(`column-${column.id}`)
        .on_mouse_move((event) => this.drag.overColumn(column.id, this.lastShown(column.id, found), event))
        .child(this.heading(column, found.length, true))
        .child(this.cards(column, found))));
  }

  oneColumn(groups) {
    const { column, found } = groups.find((group) => group.column.id === this.column);
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(18)
      .gap(12)
      .child(h_flex().flex_none().flex_wrap().gap(4).children(groups.map((group) => this.tab(group))))
      .child(this.cards(column, found).on_mouse_move((event) => this.drag.overColumn(column.id, this.lastShown(column.id, found), event)));
  }

  empty() {
    return v_flex()
      .flex_1()
      .items_center()
      .justify_center()
      .gap(14)
      .child(svg("mods/bots/art/board.svg").size(40).text_color(theme().dim))
      .child(div().text_size(13).text_color(theme().muted).child("No tasks yet"))
      .child(solidButton("first-task", "New task").on_click(() => openTask(null)));
  }

  epicItem(state) {
    const { epic, lead } = state;
    const open = { id: "details", label: "Details", press: () => openTask(epic.id) };
    return { ...state, buttons: [...actionsFor(epic, lead).filter((action) => action.main), open].map(actionButton) };
  }

  epics({ epics, epic }, botOf) {
    const limit = this.shown.epics ?? cardsShown;
    const items = epicsInOrder(epics, botOf).map((state) => this.epicItem(state));
    const more = quietButton("more-epics", "Show more", (cx) => {
      this.shown.epics = limit + cardsShown;
      cx.notify();
    });
    return epicsRow(items.slice(0, limit), epic?.id, chooseEpic, items.length > limit ? [more] : []);
  }

  values({ values, fields }) {
    const projects = values.project.toSorted(inNameOrder).map((project) => ({ value: project, label: project }));
    const rows = [{ field: "project", shown: projects }, ...cardFields.map(({ field, choices }) => ({ field, shown: choices.filter(({ value }) => values[field].includes(value)) }))];
    return h_flex()
      .id("field-filter")
      .flex_none()
      .px(18)
      .pb(12)
      .gap(18)
      .items_center()
      .overflow_x_scroll()
      .children(rows.filter(({ shown }) => shown.length).map(({ field, shown }) => h_flex()
        .flex_none()
        .gap(6)
        .children(shown.map(({ value, label }) => choiceButton(`filter-${field}-${value}`, label, fields[field] === value, () => chooseValue(field, fields[field] === value ? null : value)).flex_none().role("button")))));
  }

  bots({ epic, bot, names, hasFields }) {
    const choices = names.map((name) => choiceButton(`filter-${name}`, shownName(name), name === bot, () => chooseBot(name === bot ? null : name)).flex_none().role("button"));
    return h_flex()
      .id("bot-filter")
      .flex_none()
      .px(18)
      .pb(12)
      .gap(6)
      .items_center()
      .overflow_x_scroll()
      .child(choiceButton("filter-everyone", "All bots", !bot, () => chooseBot(null)).flex_none().role("button"))
      .children(choices)
      .when(Boolean(epic) || hasFields, (element) => element.child(quietButton("show-everything", "Show all tasks", showEverything).pl(6)));
  }

  groups(botOf) {
    return groupsOf(filtered(this.tasks).tasks, botOf);
  }

  tasksOf(found, botOf) {
    if (!found.tasks.length) return div().flex_1().px(18).pt(20).text_center().text_size(13).text_color(theme().muted).child(emptyMessage(found));
    const groups = this.groups(botOf);
    return this.width >= widthForColumns ? this.allColumns(groups) : this.oneColumn(groups);
  }

  body() {
    if (!this.loaded) return div();
    if (!this.tasks.length) return this.empty();
    const found = filtered(this.tasks);
    const botOf = oncePerBot();
    return v_flex()
      .flex_1()
      .min_h(0)
      .when(found.epics.length > 0, (element) => element.child(this.epics(found, botOf)))
      .when(found.names.length > 1 || Boolean(found.bot) || Boolean(found.epic) || found.hasFields, (element) => element.child(this.bots(found)))
      .when(Object.values(found.values).some((values) => values.length > 0), (element) => element.child(this.values(found)))
      .child(this.tasksOf(found, botOf));
  }

  render(cx) {
    if (this.failures >= quickTries && !this.isTrying) return this.broken();
    this.isTrying = false;
    this.saysWhy = false;
    this.reason = null;
    this.unfinished = true;
    try {
      const board = this.draw(cx);
      this.unfinished = false;
      this.recovered();
      return board;
    } catch (error) {
      this.reason = error.message;
      if (this.failures < quickTries) throw error;
      return this.broken();
    }
  }

  draw(cx) {
    const colors = theme();
    this.follow(cx);
    this.window.clear();
    return v_flex()
      .id("board")
      .relative()
      .size_full()
      .bg(colors.background)
      .on_window_mouse_move((event, cx) => this.drag.follow(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drop(cx))
      .on_size_change((size, cx) => {
        this.width = size.width / (settings().zoom || 1);
        cx.notify();
      })
      .child(h_flex()
        .h(52)
        .px(18)
        .flex_none()
        .items_center()
        .gap(14)
        .child(div().flex_none().text_size(15).font_semibold().text_color(colors.foreground).child("Board"))
        .child(div().id("drag-refusal").flex_1().min_w(0).text_size(12).text_color(colors.blocked).child(this.drag.refusal ?? ""))
        .child(h_flex().flex_none().gap(4).child(inboxButton()).child(div()
          .id("new-task")
          .flex_none()
          .p(7)
          .rounded(8)
          .role("button")
          .accessibility_label("New task")
          .tooltip("New task")
          .cursor_pointer()
          .hover((style) => style.bg(colors.hover))
          .on_click(() => openTask(null))
          .child(svg("mods/workspace-chrome/plus.svg").size(17).text_color(colors.muted)))))
      .when(Boolean(this.error), (element) => element.child(div().px(18).pb(8).flex_none().text_size(12).text_color(colors.blocked).child(this.error ?? "")))
      .child(this.body())
      .when(Boolean(this.drag.isActive() && this.drag.card.point), (element) => element.child(this.drag.ghost()));
  }
}
