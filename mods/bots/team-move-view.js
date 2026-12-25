import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { solidButton } from "./pieces.js";
import { hasMoved, setMoved } from "./team-move.js";

export function movedNotice() {
  const colors = theme();
  if (!hasMoved()) return [];
  return [v_flex()
    .id("team-moved")
    .flex_none()
    .p(12)
    .gap(10)
    .rounded(10)
    .bg(colors.raised)
    .child(div().text_size(13).text_color(colors.foreground).child("The team moved to another app. The bots command only reads here."))
    .child(div().flex().child(solidButton("undo-move", "Undo").on_click((_event, cx) => cx.spawn(() => setMoved(false)))))];
}
