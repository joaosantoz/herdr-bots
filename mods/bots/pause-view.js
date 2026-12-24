import { div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { isPaused, togglePause } from "./pause.js";
import { solidButton } from "./pieces.js";

const toggle = (_event, cx) => cx.spawn(togglePause);

export function pauseButton() {
  const colors = theme();
  const label = isPaused() ? "Continue all" : "Pause all";
  return div()
    .id("pause-all")
    .size(34)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(9)
    .cursor_pointer()
    .role("button")
    .accessibility_label(label)
    .tooltip(label)
    .hover((style) => style.bg(colors.hover))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click(toggle)
    .child(svg(isPaused() ? "mods/bots/art/continue.svg" : "mods/bots/art/pause.svg").size(16).text_color(isPaused() ? colors.blocked : colors.muted));
}

export function pausedNotice() {
  const colors = theme();
  if (!isPaused()) return [];
  return [v_flex()
    .id("paused")
    .flex_none()
    .p(12)
    .gap(10)
    .rounded(10)
    .bg(colors.raised)
    .child(div().text_size(13).text_color(colors.foreground).child("Everything is paused. No new task or room message is sent."))
    .child(div().flex().child(solidButton("continue-all", "Continue").on_click(toggle)))];
}
