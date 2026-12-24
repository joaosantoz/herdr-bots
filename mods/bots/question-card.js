import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { quietButton } from "./pieces.js";
import { isAnswering } from "./questions.js";
import { refuses } from "./request-view.js";
import { shownName } from "./names.js";

function optionButton(option, index, enabled, isHeld, answer) {
  const colors = theme();
  const mark = option.checked ? "✓" : "";
  return h_flex()
    .id(`option-${index}`)
    .w_full()
    .px(12)
    .py(8)
    .gap(10)
    .items_center()
    .rounded(10)
    .border(1)
    .opacity(isHeld ? 0.5 : 1)
    .border_color(option.checked ? colors.foreground : colors.border)
    .when(enabled, (element) => element
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .on_click((event, cx) => {
        if (event.click_count < 2) answer(index, cx);
      }))
    .child(v_flex()
      .flex_1()
      .min_w(0)
      .child(div().text_size(13).text_color(colors.foreground).child(option.label))
      .when(Boolean(option.description), (element) => element.child(div().text_size(12).text_color(colors.muted).child(option.description))))
    .when(option.checked !== null, (element) => element.child(div().w(16).flex_none().text_size(13).text_color(colors.foreground).child(mark)));
}

const notices = {
  changed: "The request changed. Read it before you answer.",
  ignored: "The bot didn't take the answer.",
  unsure: "The app can't tell if your answer arrived. Look at the terminal before you send it again.",
  late: "The app can't tell if the request has more below. Answer in the terminal.",
  partial: "The app can't see the whole request. Read it and answer in the terminal.",
  missing: "The app doesn't have this request yet and keeps trying. You can answer in the terminal.",
};

export const unknownNotice = (name) => `${shownName(name)} asks something that the app can't read. Answer in the terminal`;

const unknownPart = (unknown) => `The app doesn't know a part of this request: ${unknown.join(", ")}. Answer in the terminal.`;

function noticeOf(bot, { notice: told, tried, isPartial, isMissing, unknown = [] }, isLate, enabled, openTerminal, answer) {
  if (isAnswering(bot)) return [div().id("question-notice").text_size(12).text_color(theme().muted).child("Answering…")];
  const [notice] = [isMissing && "missing", isPartial && "partial", isLate && "late", told].filter(Boolean);
  if (!notices[notice]) return [];
  return [h_flex()
    .id("question-notice")
    .gap(12)
    .items_center()
    .child(div().flex_1().min_w(0).text_size(12).text_color(theme().blocked).child(notice === "partial" && unknown.length ? unknownPart(unknown) : notices[notice]))
    .when(notice === "ignored" && tried !== null && enabled, (element) => element.child(quietButton("question-again", "Try again", (cx) => answer(tried, cx))))
    .when(Boolean(openTerminal), (element) => element.child(quietButton("question-terminal", "Open terminal", openTerminal)))];
}

function linesOf(text, { scroll, height, lineHeight, mark, moved }) {
  return div()
    .id("question-text")
    .relative()
    .max_h(height)
    .overflow_y_scroll()
    .when(Boolean(scroll), (element) => element.track_scroll(scroll))
    .on_scroll_wheel((_event, cx) => moved(cx))
    .text_size(13)
    .line_height(`${lineHeight}px`)
    .text_color(theme().foreground)
    .children(text.split("\n").map((line) => div().flex_none().child(line || " ")))
    .when(mark !== null, (element) => element.child(div().id("question-mark").absolute().left(0).top(mark).w(1).h(lineHeight)));
}

function moreBelow({ below, open }) {
  if (!below) return [];
  return [quietButton("question-more", `${below} more ${below === 1 ? "line" : "lines"}`, open).tab_index(0).focus((style) => style.text_color(theme().foreground)).underline()];
}

function typedAnswer(text, buttons = []) {
  const colors = theme();
  return v_flex()
    .id("typed-answer")
    .gap(6)
    .child(div().text_size(12).text_color(colors.muted).child("You wrote:"))
    .child(div().id("typed-text").min_w(0).max_h(120).overflow_y_scroll().text_size(13).text_color(colors.foreground).child(text))
    .child(h_flex().gap(12).child(quietButton("copy-typed", "Copy", (cx) => cx.write_to_clipboard(text))).children(buttons));
}

export function doubtCard(text, dismiss) {
  const colors = theme();
  return v_flex()
    .id("answer-in-doubt")
    .w_full()
    .p(14)
    .gap(10)
    .rounded(16)
    .bg(colors.raised)
    .child(div().text_size(12).text_color(colors.blocked).child("The terminal closed, and the app can't tell if your answer arrived. Look at the conversation before you send it again."))
    .child(typedAnswer(text, [quietButton("dismiss-typed", "Dismiss", dismiss)]));
}

export function questionCard(bot, question, view, link, openTerminal, answer) {
  const { text, isReady, isPartial, approves, typed, countdown, notes = [] } = question;
  const waits = approves && !question.hasSeen && view.below !== 0;
  const isHeld = (option) => waits && !refuses(option);
  const options = isPartial ? [] : question.options;
  const colors = theme();
  const enabled = isReady && !isAnswering(bot);
  return v_flex()
    .id(`question-${bot.name}`)
    .w_full()
    .p(14)
    .gap(10)
    .rounded(16)
    .bg(colors.raised)
    .opacity(enabled || isPartial ? 1 : 0.6)
    .child(h_flex()
      .justify_between()
      .items_center()
      .child(div().text_size(13).font_semibold().text_color(colors.foreground).child(`${shownName(bot.name)} needs you`))
      .child(div()
        .id("question-link")
        .cursor_pointer()
        .text_size(12)
        .text_color(colors.muted)
        .hover((style) => style.text_color(colors.foreground))
        .on_click(() => link.press())
        .child(link.label)))
    .child(linesOf(text, view))
    .children(approves ? moreBelow(view) : [])
    .when(notes.length > 0, (element) => element.child(v_flex().id("question-notes").text_size(12).text_color(colors.muted).children(notes.map((note) => div().child(note)))))
    .when(Boolean(countdown), (element) => element.child(div().id("question-countdown").text_size(12).text_color(colors.muted).child(`Claude Code blocks this request in ${countdown}`)))
    .children(noticeOf(bot, question, waits && view.isLate, enabled, openTerminal, answer))
    .when(Boolean(typed), (element) => element.child(typedAnswer(typed)))
    .child(v_flex().gap(6).children(options.map((option, index) => option.free || option.hidden ? null : optionButton(option, index, enabled && !isHeld(option), isHeld(option), answer)).filter(Boolean)))
    .when(options.some((option) => option.free), (element) => element.child(div().text_size(12).text_color(colors.muted).child("Or type another answer below.")));
}
