import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, run, terminals, theme } from "herdr";
import { shortened } from "./board.js";
import { openReason } from "./reason-dialog.js";
import { roomMembers } from "./rooms.js";
import { selectedBot, selectedRoom } from "./team.js";

const levelColors = { error: "blocked", warning: "working", success: "done", info: "accent" };
const reasonLines = 2;
const reasonLineHeight = 16;
const widestReason = 90;
const wideCharacter = /[A-Zmw@%]|[^ -\u00ff]/;

function startOf(reason) {
  let width = 0;
  const end = [...reason.slice(0, widestReason + 1)].findIndex((character) => {
    width += wideCharacter.test(character) ? 2 : 1;
    return width > widestReason;
  });
  return end < 0 ? reason : shortened(reason, end);
}

function reasonOf(level, body) {
  const line = div().text_size(12).text_color(theme().muted);
  if (level !== "error") return line.truncate().child(body.split("\n", 1)[0]);
  return line.max_h(reasonLines * reasonLineHeight).overflow_hidden().line_height(`${reasonLineHeight}px`).child(startOf(body.trim().replace(/\s+/g, " ")));
}

export class BotNotice {
  init() {
    const { action, overlay } = props();
    const terminal = terminals().find((candidate) => candidate.address === action?.args?.terminal);
    const visible = selectedRoom() ? roomMembers(selectedRoom()) : [selectedBot()];
    if (terminal?.name && visible.includes(terminal.name)) closeOverlay(overlay);
  }

  render() {
    const colors = theme();
    const { title, body, level, action, overlay } = props();
    return h_flex()
      .id("notice")
      .size_full()
      .px(18)
      .gap(12)
      .items_center()
      .bg(colors.popover)
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .on_click(() => {
        if (action?.name) run(action.name, action.args ?? {});
        if (level === "error" && !action?.name) openReason(title ?? "", body ?? "");
        closeOverlay(overlay);
      })
      .child(div().size(8).rounded(4).flex_none().bg(colors[levelColors[level] ?? "accent"]))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .child(div().truncate().text_size(13).font_semibold().text_color(colors.foreground).child(title ?? ""))
        .when(Boolean(body), (element) => element.child(reasonOf(level, body))));
  }
}
