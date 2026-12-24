import { div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "./drawing.js";

function actionButton({ id, icon, label, enabled, press }) {
  const colors = theme();
  return div()
    .id(id)
    .size(18)
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .role("button")
    .accessibility_label(label)
    .tooltip(label)
    .when(enabled, (element) => element
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => press(cx)))
    .child(svg(`mods/bots/art/${icon}.svg`).size(13).text_color(enabled || icon === "check" ? colors.muted : colors.dim));
}

export function withActions(content, visible, actions) {
  return v_flex()
    .relative()
    .min_w(0)
    .child(content)
    .child(v_flex().absolute().top(0).right(-21).opacity(visible ? 1 : 0).children(actions.map(actionButton)));
}
