import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { drawing } from "./avatar.js";
import { theme } from "./drawing.js";
import { typedView } from "./labels.js";
import { lookOf } from "./look.js";
import { quietButton, timeOf } from "./pieces.js";
import { drawnProfile } from "./profiles.js";
import { shownName } from "./names.js";

const shownLines = 3;
const lineLength = 95;

export function beginningOfMessage(text) {
  let left = shownLines;
  const shown = [];
  for (const line of text.split("\n")) {
    if (left <= 0) break;
    shown.push(line.slice(0, left * lineLength));
    left -= Math.max(1, Math.ceil(line.length / lineLength));
  }
  const beginning = shown.join("\n").trimEnd();
  return beginning.length < text.trimEnd().length ? `${beginning}…` : text;
}

export function messageCard({ id, time, from, to, text }, expanded, toggle) {
  const colors = theme();
  const beginning = beginningOfMessage(text);
  return v_flex()
    .min_w(0)
    .p(12)
    .gap(8)
    .rounded(12)
    .border(1)
    .border_color(colors.border)
    .child(h_flex()
      .gap(8)
      .items_center()
      .text_size(12)
      .text_color(colors.foreground)
      .child(div().relative().size(20).flex_none().child(drawing(lookOf(from, drawnProfile(from)), "open", 20)))
      .child(div().min_w(0).truncate().child(shownName(from)))
      .child(div().flex_none().text_color(colors.muted).child("→"))
      .child(div().flex_1().min_w(0).truncate().child(shownName(to)))
      .child(timeOf({ id, time })))
    .child(div().min_w(0).text_size(13).text_color(colors.foreground).child(typedView(`message-text-${id}`, expanded ? text : beginning)))
    .when(beginning !== text, (element) => element.child(h_flex().child(quietButton(`more-${id}`, expanded ? "Show less" : "Show more", toggle))));
}
