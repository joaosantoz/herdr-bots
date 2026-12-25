import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "./drawing.js";
import { partsOf } from "./image-text.js";
import { KeptTexts } from "./kept-texts.js";
import { markdownView } from "./labels.js";

const mostKept = 200;
const mostCharacters = 2_000_000;
const timeOfNotice = 1500;
const opening = /^(?:`{3,}|~{3,})/;
const definition = /^ {0,3}\[[^\]]+\]:/m;
const kept = new KeptTexts(mostKept, mostCharacters);
let copied = null;

function piecesIn(text) {
  const pieces = [];
  let isInBlock = false;
  for (const { kind, lines } of partsOf(text)) {
    const opens = kind === "opening" && opening.test(lines[0]);
    if (opens) pieces.push({ lines: [], code: [] });
    if (!opens && !isInBlock && (!pieces.length || pieces.at(-1).code)) pieces.push({ lines: [], code: null });
    isInBlock = opens || (isInBlock && kind === "code");
    pieces.at(-1).lines.push(...lines);
    if (isInBlock && kind === "code") pieces.at(-1).code.push(...lines);
  }
  return pieces.map(({ lines, code }) => ({ text: lines.join("\n"), code: code && code.join("\n") })).filter(({ text: shown }) => shown.trim());
}

// A block inside a list or a quote stays in its place, without a button, because the text around it would lose its form. So does a text with addresses in a separate line.
export function splitBlocks(text) {
  if (!/^(?:```|~~~)/m.test(text) || definition.test(text)) return [{ text, code: null }];
  return kept.read(text, () => piecesIn(text));
}

function copy(id, code, cx) {
  cx.write_to_clipboard(code);
  copied = id;
  cx.notify();
  cx.timer.after(timeOfNotice, (cx) => {
    if (copied !== id) return;
    copied = null;
    cx.notify();
  });
}

function copyButton(id, code) {
  const colors = theme();
  return div()
    .id(id)
    .absolute()
    .top(6)
    .right(6)
    .px(8)
    .py(3)
    .rounded(7)
    .border(1)
    .border_color(colors.border)
    .bg(colors.background)
    .text_size(12)
    .text_color(colors.muted)
    .cursor_pointer()
    .role("button")
    .tooltip("Copy only this block")
    .hover((style) => style.text_color(colors.foreground))
    .on_click((_event, cx) => copy(id, code, cx))
    .child(copied === id ? "Copied" : "Copy");
}

export function markdownWithBlocks(id, text) {
  const pieces = splitBlocks(text);
  if (pieces.length === 1 && !pieces[0].code) return markdownView(id, text);
  return v_flex().min_w(0).gap(10).children(pieces.map((piece, index) => {
    const view = markdownView(`${id}-part-${index}`, piece.text);
    return piece.code ? div().relative().min_w(0).child(view).child(copyButton(`copy-block-${id}-${index}`, piece.code)) : view;
  }));
}
