import { div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { avatar } from "./avatar.js";
import { theme } from "./drawing.js";
import { activeMention, followDismissed, highlightedIndex, mentionOptions, mentionReplacement } from "./mentions.js";
import { coversArcs } from "./motions.js";
import { shownName } from "./names.js";
import { readBot, statusLabels } from "./team.js";

const avatarSize = 22;
const quietStatuses = ["idle", "done"];
const bindings = ["up", "down", "tab", "escape"].map((keystroke) => ({ keystroke, action: `mention_${keystroke}`, context: "MentionMenu > Input" }));

export class MentionMenu {
  constructor(message, members) {
    this.message = message;
    this.members = members;
    this.scroll = ScrollHandle.new();
    this.dismissed = null;
    this.chosen = null;
    this.shown = null;
    this.restoredText = null;
  }

  restored() {
    this.restoredText = this.message.value();
  }

  isAsRestored(text, cursor) {
    return text === this.restoredText && cursor === text.length;
  }

  current(insertedBreak = 0) {
    const { start, end } = this.message.selected_range();
    const value = this.message.value();
    const cursor = end - insertedBreak;
    if (this.isAsRestored(value.slice(0, cursor) + value.slice(end), cursor)) return null;
    const mention = start === end ? activeMention(value, cursor) : null;
    if (!mention || mention.start === this.dismissed?.start) return null;
    const options = mentionOptions(mention.query, this.members(), shownName);
    if (!options.length) return null;
    const key = `${mention.start} ${mention.query}`;
    const index = highlightedIndex(options, mention.query, this.chosen?.key === key ? this.chosen.name : null);
    return { mention, cursor: end, key, options, index };
  }

  refresh(cx) {
    const value = this.message.value();
    const { end } = this.message.selected_range();
    if (!this.isAsRestored(value, end) && !this.isAsRestored(value.replace(/\n$/, ""), end - 1)) this.restoredText = null;
    this.dismissed = followDismissed(this.dismissed, this.message.value());
    const shown = this.shown;
    const current = this.current();
    this.shown = current?.key ?? null;
    if (this.shown === shown) return;
    if (current) this.scroll.scroll_to_item(current.index);
    cx.notify();
    if (current && !shown) cx.bind_keys(bindings);
  }

  forget() {
    this.dismissed = null;
  }

  move(step, cx) {
    const current = this.current();
    if (!current) return;
    const index = (current.index + step + current.options.length) % current.options.length;
    this.chosen = { key: current.key, name: current.options[index].name };
    this.scroll.scroll_to_item(index);
    cx.notify();
  }

  dismiss(cx) {
    const current = this.current();
    if (!current) return;
    this.dismissed = { start: current.mention.start, text: this.message.value() };
    this.refresh(cx);
  }

  insert(current, shown, cx) {
    if (!current) return false;
    const { range, text } = mentionReplacement(current.mention, current.cursor, shown ?? current.options[current.index].shown, this.message.value());
    this.message.set_selected_range(range);
    this.message.replace(text);
    this.message.focus();
    this.refresh(cx);
    return true;
  }

  acceptOnEnter(cx) {
    const cursor = this.message.selected_range().end;
    const insertedBreak = this.message.value()[cursor - 1] === "\n" ? 1 : 0;
    return this.insert(this.current(insertedBreak), null, cx);
  }

  row({ name, shown, wholeRoom }, highlighted) {
    const colors = theme();
    const bot = wholeRoom ? null : readBot(name);
    const picture = bot ? avatar(bot, avatarSize) : div().size(avatarSize).flex_none().flex().items_center().justify_center().text_size(14).text_color(colors.muted).child("@");
    const detail = bot ? statusLabels[bot.status] : "Whole room";
    return h_flex()
      .id(`mention-${name}`)
      .h(34)
      .px(8)
      .gap(10)
      .flex_none()
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .when(highlighted, (element) => element.bg(colors.selected))
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => this.insert(this.current(), shown, cx))
      .child(picture)
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(colors.foreground).child(shown))
      .when(Boolean(detail) && !quietStatuses.includes(bot?.status), (element) => element.child(div().flex_none().text_size(11).text_color(colors.muted).child(detail ?? "")));
  }

  list({ options, index }) {
    const colors = theme();
    return coversArcs(v_flex())
      .id("mentions")
      .absolute()
      .left(0)
      .bottom_full()
      .mb(8)
      .w(280)
      .max_w("100%")
      .max_h(264)
      .p(6)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .rounded(14)
      .border(1)
      .border_color(colors.border)
      .bg(colors.popover)
      .shadow_lg()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .children(options.map((option, position) => this.row(option, position === index)));
  }

  render(field) {
    const current = this.current();
    const wrapper = div()
      .id("message-with-mentions")
      .relative()
      .w_full()
      .on_key_up((_event, cx) => this.refresh(cx))
      .on_mouse_up("left", (_event, cx) => this.refresh(cx))
      .child(field);
    if (!current) return wrapper;
    return wrapper
      .key_context("MentionMenu")
      .on_action("mention_up", (_event, cx) => this.move(-1, cx))
      .on_action("mention_down", (_event, cx) => this.move(1, cx))
      .on_action("mention_tab", (_event, cx) => this.insert(this.current(), null, cx))
      .on_action("mention_escape", (_event, cx) => this.dismiss(cx))
      .child(this.list(current));
  }
}
