import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { quietButton } from "./pieces.js";
import { plainPreview } from "./plain-text.js";
import { shownName } from "./names.js";

const longestBeginning = 200;

export const heightOfQuote = ({ quote }) => (quote ? 48 : 0);

const beginningOfQuote = ({ text }) => plainPreview(text, longestBeginning).toWellFormed();

function quoteLines(title, quote) {
  const colors = theme();
  return v_flex()
    .min_w(0)
    .pl(10)
    .gap(2)
    .border_l(2)
    .border_color(colors.muted)
    .text_size(12)
    .child(div().min_w(0).truncate().font_semibold().text_color(colors.foreground).child(title))
    .child(div().min_w(0).truncate().text_color(colors.muted).child(beginningOfQuote(quote)));
}

export const quoteInMessage = (id, quote, open) => quoteLines(shownName(quote.author), quote)
  .id(`quote-${id}`)
  .mb(8)
  .cursor_pointer()
  .role("button")
  .accessibility_label(`Go to the message of ${shownName(quote.author)}`)
  .tooltip("Go to this message")
  .on_click((_event, cx) => open(quote, cx));

export const quoteInField = (quote, cancel) => h_flex()
  .w_full()
  .px(16)
  .gap(12)
  .items_center()
  .child(quoteLines(`Reply to ${shownName(quote.author)}`, quote).flex_1())
  .child(quietButton("cancel-quote", "Cancel", cancel));

export const replyAction = (item, enabled, press) => ({ id: `reply-${item.id}`, icon: "reply", label: "Reply", enabled, press });
