import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { choiceButton } from "./pieces.js";

export function skillChoices(skills, selected, choose) {
  const choices = skills.map(({ name, description }) => choiceButton(`skill-${name}`, name, name === selected, (cx) => choose(name, cx)).tooltip(description));
  return div()
    .id("skills")
    .flex_none()
    .max_h(72)
    .overflow_y_scroll()
    .child(h_flex().flex_wrap().gap(6).child(choiceButton("no-skill", "None", !selected, (cx) => choose("", cx))).children(choices));
}
