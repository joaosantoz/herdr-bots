import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { shortened } from "./board.js";
import { quietButton } from "./pieces.js";
import { cleaned } from "./requests.js";
import { describeChange, groupedChanges } from "./task-history.js";
import { shortTime } from "./team.js";

const changesShown = 5;
const longestChange = 300;

const changeText = (changes) => cleaned(describeChange(changes)).replace(/\s+/g, " ");

export function lastChange(changes) {
  const last = groupedChanges(changes).at(-1);
  return last ? { text: changeText(last.map((change) => ({ ...change, note: null }))), time: last[0].time } : null;
}

const shownText = (changes) => (changes[0].field === "comment" ? changeText(changes) : shortened(changeText(changes), longestChange));

function changeLine(changes, index) {
  const colors = theme();
  return h_flex()
    .id(`change-${index}`)
    .gap(12)
    .items_start()
    .text_size(12)
    .child(div().flex_1().min_w(0).text_color(colors.foreground).child(shownText(changes)))
    .child(div().flex_none().text_color(colors.muted).child(shortTime(changes[0].time)));
}

export function historySection(changes, expanded, expand) {
  const groups = groupedChanges(changes).reverse();
  const shown = expanded ? groups : groups.slice(0, changesShown);
  return v_flex()
    .id("task-history")
    .flex_none()
    .gap(8)
    .child(div().text_size(12).text_color(theme().muted).child("History"))
    .children(shown.map(changeLine))
    .when(shown.length < groups.length, (element) => element.child(h_flex().child(quietButton("more-changes", "Show more", expand))));
}
