import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, run, terminals, theme } from "herdr";
import { roomMembers } from "./rooms.js";
import { selectedBot, selectedRoom } from "./team.js";

const levelColors = { error: "blocked", warning: "working", success: "done", info: "accent" };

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
        closeOverlay(overlay);
      })
      .child(div().size(8).rounded(4).flex_none().bg(colors[levelColors[level] ?? "accent"]))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .child(div().truncate().text_size(13).font_semibold().text_color(colors.foreground).child(title ?? ""))
        .when(Boolean(body), (element) => element.child(div().truncate().text_size(12).text_color(colors.muted).child(body.split("\n", 1)[0]))));
  }
}
