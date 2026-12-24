import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setShared, shared, window } from "herdr";
import { theme } from "./drawing.js";

export const views = [
  { id: "chat", label: "Conversations", icon: "mods/workspace-chrome/square-pen.svg" },
  { id: "team", label: "Team", icon: "mods/bots/art/team.svg" },
  { id: "board", label: "Board", icon: "mods/bots/art/board.svg" },
  { id: "settings", label: "Settings", icon: "mods/bots/art/settings.svg" },
];

const widthBeside = 840;
const widthToReturn = 860;

const savedView = () => shared("bots.view") ?? "chat";

const isCovering = () => shared("bots.inboxCovers") === true;

export const isTerminalExpanded = () => shared("bots.expanded") === true;

export const openView = () => (savedView() === "inbox" ? "chat" : savedView());

export const isInboxOpen = () => shared("bots.inbox") ?? savedView() === "inbox";

export const inboxCovers = () => isInboxOpen() && isCovering();

export const isShown = (id) => openView() === id && !inboxCovers();

export const closeInbox = () => setShared("bots.inbox", false);

export const toggleInbox = () => setShared("bots.inbox", !isInboxOpen());

export const isChatOnScreen = () => Boolean(window()?.visible) && !isTerminalExpanded() && isShown("chat");

export function followWidth(width) {
  const covers = width < (isCovering() ? widthToReturn : widthBeside);
  if (covers !== isCovering()) setShared("bots.inboxCovers", covers);
}

export function showView(id) {
  setShared("bots.inbox", isInboxOpen() && !inboxCovers());
  setShared("bots.view", id);
}

const inboxCount = () => shared("bots.inboxCount") ?? 0;

export function shareInboxCount(count) {
  if (count !== inboxCount()) setShared("bots.inboxCount", count);
}

function countMark(count) {
  const colors = theme();
  return h_flex()
    .absolute()
    .top(1)
    .right(1)
    .h(13)
    .min_w(13)
    .px(3)
    .items_center()
    .justify_center()
    .rounded(7)
    .bg(colors.blocked)
    .text_size(9)
    .font_semibold()
    .text_color(colors.background)
    .child(count > 9 ? "9+" : String(count));
}

export function inboxButton() {
  const colors = theme();
  const count = inboxCount();
  return div()
    .id("toggle-inbox")
    .relative()
    .flex_none()
    .p(7)
    .rounded(8)
    .cursor_pointer()
    .role("button")
    .accessibility_label(count ? `Inbox, ${count} waiting` : "Inbox")
    .tooltip("Inbox (⌘⇧I)")
    .when(isInboxOpen(), (element) => element.bg(colors.selected))
    .hover((style) => style.bg(colors.hover))
    .on_click(toggleInbox)
    .child(svg("mods/bots/art/inbox.svg").size(17).text_color(isInboxOpen() ? colors.foreground : colors.muted))
    .when(count > 0, (element) => element.child(countMark(count)));
}

export function viewButtons() {
  const colors = theme();
  if (views.length < 2) return [];
  return [h_flex().flex_none().gap(4).children(views.map((view) => div()
    .id(`view-${view.id}`)
    .p(8)
    .rounded(9)
    .cursor_pointer()
    .role("button")
    .accessibility_label(view.label)
    .tooltip(view.id === "board" ? `${view.label} (⌘⇧O)` : view.label)
    .bg(openView() === view.id ? colors.selected : colors.chrome)
    .hover((style) => style.bg(colors.hover))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(() => showView(view.id))
    .child(svg(view.icon).size(15).text_color(openView() === view.id ? colors.foreground : colors.muted))))];
}
