import { div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { notify, settings } from "herdr";
import { actionsFor, hasOrder, shortened } from "./board.js";
import { theme } from "./drawing.js";
import { coversArcs } from "./motions.js";
import { labelOfColumn } from "./task-history.js";
import { columnOf, isHeld, isWithBot, moveTask, placeTask } from "./tasks.js";
import { shownName } from "./names.js";

const shortestDrag = 6;
const scrollPause = 250;

const enteredAlone = {
  doing: "A card enters Doing only with Start.",
  attention: "A card enters Needs you by itself, when its bot needs something from you.",
};

function pointerIn(event) {
  const zoom = settings().zoom || 1;
  return { x: event.local_position.x / zoom, y: event.local_position.y / zoom };
}

const canMove = (task, bot, to) => (task.state === "done" && to === "backlog") || actionsFor(task, bot).some((action) => action.id === `move-${to}`);

function refusalFor(task, bot, to) {
  const from = columnOf(task, bot);
  if (from === to && (!hasOrder(to) || hasOrder(task.state))) return null;
  if (enteredAlone[to]) return enteredAlone[to];
  if (isHeld(task)) return "This card was started and waits for other tasks. Stop it before you move it.";
  if (isWithBot(task) || task.run_state === "waiting") return `This card was started with ${shownName(bot.name)}. Stop it before you move it.`;
  if (canMove(task, bot, to)) return null;
  if (task.skill_problem) return "Choose a skill for this card before you move it.";
  return `A card in ${labelOfColumn(from)} can't go to ${labelOfColumn(to)}. Move it to To do first.`;
}

function isSamePlace(ids, id, { neighbor, side }) {
  const from = ids.indexOf(id);
  const at = ids.indexOf(neighbor);
  return from >= 0 && (at === from || at === from + (side === "before" ? 1 : -1));
}

export class CardDrag {
  init(columns, giveUp) {
    this.giveUp = giveUp;
    this.card = null;
    this.moved = false;
    this.refusal = null;
    this.scrolledAt = 0;
    this.scrolls = Object.fromEntries(columns.map((column) => [column, ScrollHandle.new()]));
  }

  press(task, bot) {
    this.card = { task, bot, from: columnOf(task, bot), target: null };
    this.moved = false;
  }

  isActive() {
    return Boolean(this.card && this.moved);
  }

  isDragging(id) {
    return this.isActive() && this.card.task.id === id;
  }

  follow(event, cx) {
    if (!this.card) return;
    if (event.pressed_button !== "left") {
      this.giveUp(this.card.from);
      this.card = null;
      cx.notify();
      return;
    }
    const point = pointerIn(event);
    const start = this.card.start ?? point;
    this.moved = this.moved || Math.hypot(point.x - start.x, point.y - start.y) >= shortestDrag;
    this.card = { ...this.card, start, point, at: event.position };
    if (!this.moved) return;
    this.refusal = null;
    cx.notify();
  }

  overCard(column, id, index, last, event) {
    if (!this.card || !event.bounds) return;
    const side = event.local_position.y < event.bounds.height / 2 ? "before" : "after";
    this.card = { ...this.card, target: { column, neighbor: id, side }, over: event.position };
    this.reveal(column, side === "before" ? Math.max(index - 1, 0) : Math.min(index + 1, last));
  }

  overColumn(column, last, event) {
    if (!this.card) return;
    const target = this.card.target?.column === column ? this.card.target : { column, neighbor: last, side: "after" };
    this.card = { ...this.card, target, over: event.position };
  }

  target() {
    const { target, at, over } = this.card;
    return at && over && at.x === over.x && at.y === over.y ? target : null;
  }

  reveal(column, index) {
    if (!this.moved || Date.now() - this.scrolledAt < scrollPause) return;
    this.scrolledAt = Date.now();
    this.scrolls[column].scroll_to_item(index);
  }

  refusalNow() {
    const { task, bot } = this.card;
    const target = this.target();
    return target ? refusalFor(task, bot, target.column) : null;
  }

  lineOn(column, id) {
    if (!this.isActive() || !hasOrder(column) || this.refusalNow()) return null;
    const target = this.target();
    return target?.column === column && target.neighbor === id && this.card.task.id !== id ? target.side : null;
  }

  drop(ids, cx) {
    const active = this.isActive();
    const card = active ? { ...this.card, target: this.target() } : null;
    const refusal = active ? this.refusalNow() : null;
    this.card = null;
    if (!active) return;
    cx.notify();
    this.refusal = refusal && `${refusal} Nothing was changed.`;
    const isSame = card.target?.column === card.from && (!hasOrder(card.from) || isSamePlace(ids(card.from), card.task.id, card.target));
    if (!card.target || refusal || isSame) {
      this.giveUp(card.from);
      return;
    }
    this.save(card, cx);
  }

  save({ task, from, target }, cx) {
    const { column, neighbor, side } = target;
    cx.spawn(async (cx) => {
      try {
        const saved = await (hasOrder(column) ? placeTask(task.id, task.state, column, side, neighbor) : moveTask(task.id, task.state, column));
        if (!saved) {
          this.giveUp(from);
          this.refusal = "The board changed while you dragged the card. Nothing was changed. Try again.";
        }
      } catch (error) {
        notify({ title: "Couldn't move the card", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  ghost() {
    const colors = theme();
    const { task, point } = this.card;
    const refusal = this.refusalNow();
    return coversArcs(v_flex())
      .id("dragged-card")
      .absolute()
      .left(point.x + 12)
      .top(point.y + 12)
      .w(220)
      .px(10)
      .py(6)
      .gap(4)
      .rounded(10)
      .border(1)
      .border_color(colors.border)
      .bg(colors.popover)
      .text_size(12)
      .text_color(colors.foreground)
      .child(shortened(task.title, 60))
      .when(Boolean(refusal), (element) => element.child(div().text_size(11).text_color(colors.blocked).child(refusal ?? "")));
  }
}

export const dropLine = (side) => div().absolute().left(0).right(0).h(2).bg(theme().accent).when(side === "before", (line) => line.top(0)).when(side === "after", (line) => line.bottom(0));
