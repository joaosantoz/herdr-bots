import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setShared, shared, theme } from "herdr";

export const views = [
  { id: "chat", label: "Conversations", icon: "mods/workspace-chrome/square-pen.svg" },
  { id: "team", label: "Team", icon: "mods/bots/art/team.svg" },
  { id: "board", label: "Board", icon: "mods/bots/art/board.svg" },
  { id: "inbox", label: "Inbox", icon: "mods/bots/art/inbox.svg" },
  { id: "settings", label: "Settings", icon: "mods/bots/art/settings.svg" },
];

const widthBeside = 840;
const widthToReturn = 860;

const savedView = () => shared("bots.view") ?? "chat";

const isCovering = () => shared("bots.inboxCovers") === true;

export const openView = () => (savedView() === "inbox" ? "chat" : savedView());

export const isInboxOpen = () => shared("bots.inbox") ?? savedView() === "inbox";

export const inboxCovers = () => isInboxOpen() && isCovering();

export const isShown = (id) => openView() === id && !inboxCovers();

export const closeInbox = () => setShared("bots.inbox", false);

export const toggleInbox = () => setShared("bots.inbox", !isInboxOpen());

export function followWidth(width) {
  const covers = width < (isCovering() ? widthToReturn : widthBeside);
  if (covers !== isCovering()) setShared("bots.inboxCovers", covers);
}

export function showView(id) {
  setShared("bots.inbox", isInboxOpen() && !inboxCovers());
  setShared("bots.view", id);
}

const isOpen = (id) => (id === "inbox" ? isInboxOpen() : openView() === id);

const press = (id) => (id === "inbox" ? toggleInbox() : showView(id));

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

export function viewButtons(counts) {
  const colors = theme();
  if (views.length < 2) return [];
  return [h_flex().flex_none().gap(4).children(views.map((view) => div()
    .id(`view-${view.id}`)
    .relative()
    .p(8)
    .rounded(9)
    .cursor_pointer()
    .role("button")
    .accessibility_label(counts[view.id] ? `${view.label}, ${counts[view.id]} waiting` : view.label)
    .tooltip(view.label)
    .bg(isOpen(view.id) ? colors.selected : colors.chrome)
    .hover((style) => style.bg(colors.hover))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(() => press(view.id))
    .child(svg(view.icon).size(15).text_color(isOpen(view.id) ? colors.foreground : colors.muted))
    .when(counts[view.id] > 0, (element) => element.child(countMark(counts[view.id])))))];
}
