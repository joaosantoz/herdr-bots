import { div, svg } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { notify, settings } from "herdr";
import { avatar } from "./avatar.js";
import { openRoomWith } from "./create.js";
import { theme } from "./drawing.js";
import { arrange, canReportTo, cardAt, cardSize, reportsOf } from "./hierarchy.js";
import { currentManagers, openManager, saveManager, teamNames } from "./manager.js";
import { coversArcs } from "./motions.js";
import { drawnProfile } from "./profiles.js";
import { botsRoot, drawnBot, selectBot, statusLabels } from "./team.js";
import { quietButton } from "./pieces.js";
import { openUsage } from "./usage-panel.js";
import { isUnlisted, todayText } from "./usage-view.js";
import { inboxButton } from "./views.js";
import { inShownOrder, shownName } from "./names.js";

const shortestDrag = 6;

const statusColors = { working: "working", blocked: "blocked", idle: "idle", done: "done" };

function pointerIn(event) {
  const { zoom } = settings();
  return { x: event.local_position.x / zoom, y: event.local_position.y / zoom };
}

function statusText(bot) {
  if (!bot.action) return statusLabels[bot.status] ?? bot.status;
  return `${statusLabels[bot.status] ?? bot.status} · ${bot.action}`;
}

function cardButton(id, icon, label, press) {
  const colors = theme();
  return div()
    .id(id)
    .size(22)
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .role("button")
    .accessibility_label(label)
    .tooltip(label)
    .cursor_pointer()
    .hover((style) => style.bg(colors.hover))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => {
      cx.stop_propagation();
      press();
    })
    .child(svg(`mods/bots/art/${icon}.svg`).size(14).text_color(colors.muted));
}

export class TeamView {
  init() {
    this.width = 0;
    this.hovered = null;
    this.drag = null;
    this.dragged = false;
    this.scroll = ScrollHandle.new();
  }

  resize(size, cx) {
    const width = Math.floor(size.width / settings().zoom);
    if (width === this.width) return;
    this.width = width;
    cx.notify();
  }

  hover(name, hovered, cx) {
    if (!hovered && this.hovered !== name) return;
    this.hovered = hovered ? name : null;
    cx.notify();
  }

  press(name) {
    this.drag = { name, start: null, point: null, target: null };
    this.dragged = false;
  }

  isVisible(point) {
    const offset = this.scroll.offset();
    const viewport = this.scroll.viewport_size();
    return point.x >= offset.x && point.x < offset.x + viewport.width && point.y >= offset.y && point.y < offset.y + viewport.height;
  }

  targetAt(point, cards, managers) {
    const card = this.isVisible(point) ? cardAt(cards, point) : null;
    if (!card || managers[this.drag.name] === card.name || !canReportTo(managers, this.drag.name, card.name)) return null;
    return card;
  }

  move(event, cards, managers, cx) {
    if (!this.drag) return;
    if (event.pressed_button !== "left") {
      this.drag = null;
      cx.notify();
      return;
    }
    const point = pointerIn(event);
    const start = this.drag.start ?? point;
    this.dragged = this.dragged || Math.hypot(point.x - start.x, point.y - start.y) >= shortestDrag;
    this.drag = { ...this.drag, start, point, target: this.targetAt(point, cards, managers) };
    if (this.dragged) cx.notify();
  }

  drop(cx) {
    const drag = this.drag;
    this.drag = null;
    if (!drag || !this.dragged) return;
    cx.notify();
    if (drag.target) this.changeManager(drag.name, drag.target.name, cx);
  }

  changeManager(name, manager, cx) {
    cx.spawn(async (cx) => {
      try {
        await saveManager(name, manager);
      } catch (error) {
        notify({ title: `Couldn't move ${shownName(name)}`, body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  open(name) {
    if (!this.dragged) selectBot(name);
  }

  isTarget(name) {
    return Boolean(this.dragged && this.drag?.target && this.drag.target.name === name);
  }

  frame(card) {
    const colors = theme();
    return h_flex()
      .id(card.name === null ? "team-user" : `team-bot-${card.name}`)
      .absolute()
      .left(card.x)
      .top(card.y)
      .w(cardSize.width)
      .h(cardSize.height)
      .px(12)
      .gap(12)
      .items_center()
      .rounded(12)
      .border(1)
      .border_color(this.isTarget(card.name) ? colors.accent : colors.border)
      .bg(colors.surface);
  }

  userCard(card) {
    const colors = theme();
    return this.frame(card)
      .child(div().size(36).flex_none().flex().items_center().justify_center().rounded(18).bg(colors.raised).child(svg("mods/bots/art/person.svg").size(18).text_color(colors.muted)))
      .child(div().text_size(14).font_semibold().text_color(colors.foreground).child("You"));
  }

  botCard(card, managers) {
    const colors = theme();
    const { name } = card;
    const bot = drawnBot(name);
    const { role } = drawnProfile(name);
    const reports = reportsOf(managers, name);
    const usage = todayText(name);
    return this.frame(card)
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .tooltip(statusText(bot))
      .when(this.dragged && this.drag?.name === name, (element) => element.opacity(0.4))
      .on_hover((hovered, cx) => this.hover(name, hovered, cx))
      .on_mouse_down("left", () => this.press(name))
      .on_click(() => this.open(name))
      .child(avatar(bot, 36))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .gap(1)
        .child(div().truncate().text_size(13).font_semibold().text_color(colors.foreground).child(shownName(name)))
        .when(Boolean(role), (element) => element.child(div().truncate().text_size(12).text_color(colors.muted).child(role ?? "")))
        .child(h_flex()
          .gap(6)
          .items_center()
          .child(div().size(6).flex_none().rounded(3).bg(colors[statusColors[bot.status]] ?? colors.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(colors.dim).child(statusText(bot))))
        .when(Boolean(usage), (element) => element.child(div().truncate().text_size(11).text_color(colors.dim).child(usage ?? ""))))
      .when(this.hovered === name && !this.drag?.point, (element) => element.child(v_flex()
        .flex_none()
        .gap(2)
        .child(cardButton(`manager-of-${name}`, "manager", "Change who it reports to", () => openManager(name)))
        .when(reports.length > 0, (buttons) => buttons.child(cardButton(`room-of-${name}`, "room", "New room with this team", () => openRoomWith(teamNames(), name, reports))))));
  }

  draggedBot() {
    const colors = theme();
    const { name, point } = this.drag;
    return coversArcs(h_flex())
      .absolute()
      .left(point.x + 12)
      .top(point.y + 12)
      .px(10)
      .py(6)
      .gap(8)
      .items_center()
      .rounded(10)
      .border(1)
      .border_color(colors.border)
      .bg(colors.popover)
      .text_size(12)
      .text_color(colors.foreground)
      .child(avatar(drawnBot(name), 20))
      .child(shownName(name));
  }

  tree(managers) {
    const colors = theme();
    const { width, height, cards, lines } = arrange(managers, this.width);
    return div()
      .id("team-tree")
      .relative()
      .flex_none()
      .w(width)
      .h(height)
      .on_window_mouse_move((event, cx) => this.move(event, cards, managers, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drop(cx))
      .children(lines.map((line) => div().absolute().left(line.x).top(line.y).w(line.width).h(line.height).bg(colors.border)))
      .children(cards.map((card) => (card.name === null ? this.userCard(card) : this.botCard(card, managers))))
      .when(Boolean(this.dragged && this.drag?.point), (element) => element.child(this.draggedBot()));
  }

  render() {
    const colors = theme();
    const managers = currentManagers(teamNames().toSorted(inShownOrder));
    const empty = !Object.keys(managers).length;
    return v_flex()
      .size_full()
      .bg(colors.background)
      .child(h_flex().h(52).px(18).flex_none().items_center().text_size(15).font_semibold().text_color(colors.foreground).child(div().flex_1().child("Team")).child(h_flex().flex_none().gap(12).items_center().child(inboxButton()).child(quietButton("open-usage", "Usage", openUsage))))
      .child(div()
        .id("team-area")
        .flex_1()
        .min_h(0)
        .w_full()
        .on_size_change((size, cx) => this.resize(size, cx))
        .when(empty, (element) => element.child(div().px(18).text_size(13).text_color(isUnlisted() ? colors.blocked : colors.muted).child(isUnlisted() ? `Couldn't open ${botsRoot()}` : "No bots yet")))
        .when(!empty, (element) => element.child(div().id("team-scroll").size_full().overflow_scroll().track_scroll(this.scroll).child(this.tree(managers)))));
  }
}
