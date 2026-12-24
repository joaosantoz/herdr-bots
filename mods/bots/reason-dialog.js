import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props } from "herdr";
import { fittingHeight } from "./dialog-height.js";
import { theme } from "./drawing.js";
import { solidButton } from "./pieces.js";

const markdownSigns = /[!-/:-@[-`{-~]/g;
const tabWidth = 4;

const indented = (space) => "\u00a0".repeat(space.replaceAll("\t", " ".repeat(tabWidth)).length || 1);

const asWritten = (text) => text.split(/\r?\n/).map((line) => line.replace(markdownSigns, "\\$&").replace(/^\s+|^$/, indented)).join("\\\n");

export const openReason = (title, reason) => openOverlay({ mod: "bots", kind: "dialog", width: 480, height: fittingHeight(320), props: { part: "reason", title, reason } });

export class ReasonDialog {
  render() {
    const colors = theme();
    const { title, reason, overlay } = props();
    return v_flex()
      .size_full()
      .p(20)
      .gap(14)
      .bg(colors.popover)
      .child(div().flex_none().text_size(15).font_semibold().text_color(colors.foreground).child(title))
      .child(div().id("reason-text").flex_1().min_h(0).overflow_y_scroll().text_size(13).text_color(colors.foreground).child(TextView.markdown("reason", asWritten(reason)).raw_html(false).selectable(true)))
      .child(h_flex().flex_none().justify_end().child(solidButton("close-reason", "Close").on_click(() => closeOverlay(overlay))));
  }
}
