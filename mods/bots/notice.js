import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, run, terminals, window } from "herdr";
import { shortened } from "./board.js";
import { theme } from "./drawing.js";
import { openReason } from "./reason-dialog.js";
import { roomMembers } from "./rooms.js";
import { selectedBot, selectedRoom } from "./team.js";
import { isChatOnScreen, isTerminalExpanded } from "./views.js";

const levelColors = { error: "blocked", warning: "working", success: "done", info: "accent" };
const reasonLines = 2;
const reasonLineHeight = 16;
const lineWidth = 282;
const ellipsisWidth = 7;
const mostCharacters = 130;
const widths = [
  [/[ !"'(),.:;I[\]`fijlrt{|}1]/, 4.7],
  [/[%@mwMW]|[^ -\u00ff…]/, 12.6],
  [/[#$&0-9A-ZÀ-Þbdgpq]/, 9],
];

const widthOf = (character) => widths.find(([kind]) => kind.test(character))?.[1] ?? 7;

function startOf(reason) {
  let line = 1;
  let used = 0;
  let word = 0;
  const characters = [...reason.slice(0, mostCharacters)];
  const end = characters.findIndex((character) => {
    const width = widthOf(character);
    word = character === " " ? 0 : word + width;
    used += width;
    if (line < reasonLines && used <= lineWidth) return false;
    if (line < reasonLines) {
      line += 1;
      used = word < used ? word : width;
      word = used;
    }
    return used > lineWidth - ellipsisWidth;
  });
  return end < 0 ? reason : shortened(reason, characters.slice(0, end).join("").length);
}

function reasonOf(level, body) {
  const line = div().text_size(12).text_color(theme().muted);
  if (level !== "error") return line.truncate().child(body.split("\n", 1)[0]);
  return line.max_h(reasonLines * reasonLineHeight).overflow_hidden().line_height(`${reasonLineHeight}px`).child(startOf(body.trim().replace(/\s+/g, " ")));
}

function isOnScreen(name) {
  if (isTerminalExpanded()) return Boolean(window()?.visible) && selectedBot() === name;
  if (!isChatOnScreen()) return false;
  return selectedRoom() ? roomMembers(selectedRoom()).includes(name) : selectedBot() === name;
}

export class BotNotice {
  init() {
    const { action, overlay } = props();
    const terminal = terminals().find((candidate) => candidate.address === action?.args?.terminal);
    if (terminal?.name && isOnScreen(terminal.name)) closeOverlay(overlay);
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
