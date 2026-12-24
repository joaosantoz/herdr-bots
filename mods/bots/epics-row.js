import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { avatar } from "./avatar.js";
import { withKey } from "./card-keys.js";
import { theme } from "./drawing.js";
import { nameWithTag } from "./group-view.js";
import { worksIn } from "./places.js";
import { shownName } from "./names.js";

function epicCard({ epic, lead, note, alert, buttons }, chosen, choose) {
  const colors = theme();
  return v_flex()
    .id(`epic-${epic.id}`)
    .w(250)
    .flex_none()
    .p(12)
    .gap(8)
    .rounded(12)
    .border(1)
    .border_color(chosen ? colors.foreground : colors.border)
    .bg(chosen ? colors.selected : colors.surface)
    .role("button")
    .accessibility_label(chosen ? `${withKey(epic, epic.title)}, chosen` : withKey(epic, epic.title))
    .cursor_pointer()
    .hover((style) => style.bg(colors.raised))
    .on_click(() => choose(chosen ? null : epic.id))
    .child(div().id("epic-title").min_w(0).truncate().tooltip(withKey(epic, epic.title)).text_size(13).font_semibold().text_color(colors.foreground).child(withKey(epic, epic.title)))
    .child(h_flex()
      .gap(8)
      .items_center()
      .child(avatar(lead, 18, undefined, worksIn(lead, { card: epic.id })))
      .child(h_flex()
        .flex_1()
        .min_w(0)
        .child(nameWithTag(lead.name, div().min_w(0).truncate().text_size(12).text_color(colors.muted).child(shownName(lead.name)))))
      .when(epic.parts > 0, (element) => element.child(div().flex_none().text_size(11).text_color(colors.muted).child(`${epic.parts_done} of ${epic.parts}`))))
    .child(div().id("epic-note").min_w(0).truncate().tooltip(note).text_size(12).text_color(alert ? colors.blocked : colors.muted).child(note))
    .child(h_flex().mt_auto().gap(6).children(buttons));
}

export function epicsRow(items, chosen, choose, more) {
  const colors = theme();
  return v_flex()
    .flex_none()
    .gap(8)
    .pb(14)
    .child(h_flex()
      .px(18)
      .gap(6)
      .text_size(12)
      .child(div().font_semibold().text_color(colors.foreground).child("Epics")))
    .child(h_flex()
      .id("epics")
      .px(18)
      .gap(10)
      .items_stretch()
      .overflow_x_scroll()
      .children(items.map((item) => epicCard(item, item.epic.id === chosen, choose)))
      .children(more));
}
