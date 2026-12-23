import { div, svg } from "gpui-kit";
import { TextView, Textarea, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { showImagesAsText } from "./image-text.js";
import { clockTime, dayOf, fullTime, isSameDay } from "./team.js";

export const plainPreview = (text, limit = 120) => text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);

export const centered = (element) => h_flex().w_full().flex_none().justify_center().px(24).child(element.w_full().max_w(720));

export const markdown = (id, text) => div().min_w(0).text_size(14).text_color(theme().foreground).child(TextView.markdown(id, showImagesAsText(text)).raw_html(false).selectable(true));

export function solidButton(id, label) {
  const colors = theme();
  return div()
    .id(id)
    .px(16)
    .py(8)
    .flex_none()
    .rounded(10)
    .bg(colors.solid)
    .text_color(colors.solid_foreground)
    .text_size(13)
    .font_semibold()
    .cursor_pointer()
    .hover((style) => style.opacity(0.85))
    .child(label);
}

export function choiceButton(id, label, selected, press) {
  const colors = theme();
  return div()
    .id(id)
    .px(12)
    .py(6)
    .rounded(9)
    .border(1)
    .border_color(selected ? colors.foreground : colors.border)
    .text_size(12)
    .text_color(selected ? colors.foreground : colors.muted)
    .cursor_pointer()
    .on_click((_event, cx) => press(cx))
    .child(label);
}

export function quietButton(id, label, press) {
  const colors = theme();
  return div()
    .id(id)
    .flex_none()
    .cursor_pointer()
    .text_size(12)
    .text_color(colors.muted)
    .hover((style) => style.text_color(colors.foreground))
    .on_click((_event, cx) => press(cx))
    .child(label);
}

export function roundButton(name, label, ready, press) {
  const colors = theme();
  return div()
    .id(name)
    .size(30)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(15)
    .bg(ready ? colors.solid : colors.raised)
    .tooltip(label)
    .when(ready, (element) => element.cursor_pointer().on_click((_event, cx) => press(cx)))
    .child(svg(`mods/bots/art/${name}.svg`).size(14).text_color(ready ? colors.solid_foreground : colors.dim));
}

export function notice(text, button) {
  const colors = theme();
  return h_flex()
    .w_full()
    .p(12)
    .pl(16)
    .gap(12)
    .items_center()
    .justify_between()
    .rounded(16)
    .bg(colors.raised)
    .child(div().flex_1().min_w(0).text_size(13).text_color(colors.foreground).child(text))
    .child(button);
}

export const timeOf = ({ id, time }) => div()
  .id(`time-${id}`)
  .flex_none()
  .text_size(11)
  .text_color(theme().dim)
  .tooltip(fullTime(time))
  .child(clockTime(time));

export function bubble(item, quote = null) {
  const colors = theme();
  return v_flex().items_end().gap(4).child(div()
    .max_w("80%")
    .px(14)
    .py(9)
    .rounded(18)
    .bg(colors.raised)
    .text_size(14)
    .text_color(colors.foreground)
    .children(quote ? [quote] : [])
    .child(item.text)).child(timeOf(item));
}

export const timedReply = (item) => v_flex().min_w(0).gap(4).child(markdown(item.id, item.text)).child(h_flex().child(timeOf(item)));

const startsDay = (item, previous) => !previous || !isSameDay(item.time, previous.time);

export const heightOfTime = 21;

export const heightOfDay = (item, previous) => (startsDay(item, previous) ? 31 : 0);

export function timed(item, previous, content) {
  return centered(v_flex()
    .min_w(0)
    .gap(14)
    .when(startsDay(item, previous), (element) => element.child(div().w_full().text_center().text_size(11).text_color(theme().dim).child(dayOf(item.time))))
    .child(content));
}

export function messageField(state, enabled, button, field = Textarea) {
  const colors = theme();
  return h_flex()
    .w_full()
    .pl(16)
    .pr(8)
    .py(8)
    .gap(8)
    .items_end()
    .rounded(20)
    .border(1)
    .border_color(colors.border)
    .bg(colors.surface)
    .opacity(enabled ? 1 : 0.5)
    .child(div().flex_1().min_w(0).py(4).text_size(14).text_color(colors.foreground).child(field.new(state).w_full().disabled(!enabled)))
    .child(button);
}

export function restoreText(field, text) {
  field.set_value(text);
  field.set_selected_range({ start: text.length, end: text.length });
}

export function submittedText(state) {
  const value = state.value();
  const position = state.selected_range().start;
  const insertedBreak = value[position - 1] === "\n";
  const text = insertedBreak ? value.slice(0, position - 1) + value.slice(position) : value;
  return text.trim();
}
