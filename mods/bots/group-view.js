import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { drawnProfile } from "./profiles.js";

const widestBesideName = 120;
const heightOfName = 22;

export function categoryTag(name, category) {
  const colors = theme();
  return div()
    .id(`category-of-${name}`)
    .flex_none()
    .max_w("45%")
    .truncate()
    .px(6)
    .py(1)
    .rounded(5)
    .bg(colors.raised)
    .text_size(11)
    .text_color(colors.muted)
    .tooltip(category)
    .child(category);
}

export function nameWithTag(name, text) {
  const { category } = drawnProfile(name);
  if (!category) return text;
  return h_flex()
    .h(heightOfName)
    .min_w(0)
    .gap(8)
    .flex_wrap()
    .overflow_hidden()
    .items_center()
    .child(text)
    .child(categoryTag(name, category).max_w(widestBesideName));
}

const mark = (id, label, color) => div().id(id).role("image").accessibility_label(label).size(8).flex_none().rounded(4).bg(color);

export function groupTitle({ id, title, count, closed, open, unread, blocked }, press) {
  const colors = theme();
  return h_flex()
    .id(`group-${id}`)
    .role("button")
    .accessibility_label(`${closed ? "Open" : "Close"} the group ${title}`)
    .h(28)
    .px(10)
    .gap(6)
    .flex_none()
    .items_center()
    .rounded(8)
    .cursor_pointer()
    .text_size(12)
    .text_color(colors.muted)
    .when(closed && open, (element) => element.bg(colors.selected))
    .hover((style) => style.bg(colors.hover))
    .on_click((_event, cx) => press(cx))
    .child(svg(`mods/bots/art/${closed ? "group-closed" : "group-open"}.svg`).size(12).flex_none().text_color(colors.dim))
    .child(div().min_w(0).truncate().font_medium().child(title))
    .child(div().flex_none().text_color(colors.dim).child(String(count)))
    .child(div().flex_1())
    .when(closed && blocked, (element) => element.child(mark(`blocked-${id}`, "Needs you", colors.blocked)))
    .when(closed && unread, (element) => element.child(mark(`unread-in-${id}`, "Unread", colors.accent)));
}
