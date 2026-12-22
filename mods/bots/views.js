import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setShared, shared, theme } from "herdr";

export const views = [
  { id: "chat", label: "Conversations", icon: "mods/workspace-chrome/square-pen.svg" },
  { id: "team", label: "Team", icon: "mods/bots/art/team.svg" },
  { id: "board", label: "Board", icon: "mods/bots/art/board.svg" },
];

export const openView = () => shared("bots.view") ?? "chat";

export const showView = (id) => setShared("bots.view", id);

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
    .tooltip(view.label)
    .bg(view.id === openView() ? colors.selected : colors.chrome)
    .hover((style) => style.bg(colors.hover))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(() => showView(view.id))
    .child(svg(view.icon).size(15).text_color(view.id === openView() ? colors.foreground : colors.muted))))];
}
