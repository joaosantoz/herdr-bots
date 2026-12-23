import { ScrollHandle } from "gpui-base";
import { settings } from "herdr";

const lineHeight = 20;
const closedHeight = 220;
const roomForTheRest = 440;
const timeToMeasure = 50;
const quickLooks = 20;
const mostLooks = 80;
const timeToLookSlowly = 1000;
const overlap = 2;
const widest = 300;

const zoom = () => Number(settings().zoom) || 1;

export const refuses = ({ label, description }) => /^(no|cancel|reject|deny)(,.*)?$/i.test(label.trim()) && !/\b(allow|yes|approve|accept|proceed)\b/i.test(`${label} ${description ?? ""}`);

function openHeight() {
  const available = globalThis.window?.viewport_size?.().height ?? 0;
  return Math.max(closedHeight, available / zoom() - roomForTheRest);
}

function linesBelow(scroll) {
  if (!scroll) return null;
  const { height } = scroll.viewport_size();
  if (!height) return null;
  const below = scroll.content_size().height - scroll.offset().y - height;
  return below > 1 ? Math.ceil(below / lineHeight) : 0;
}

function heightsOf(rows, total) {
  const heights = (width) => rows.map((row) => Math.max(1, Math.ceil(row.length / width)));
  const widths = Array.from({ length: widest }, (_width, index) => widest - index);
  const width = widths.find((candidate) => heights(candidate).reduce((sum, height) => sum + height, 0) >= total) ?? 1;
  return heights(width);
}

function timeToLook({ scroll, looks }) {
  if (!scroll) return 1;
  return looks > quickLooks ? timeToLookSlowly : timeToMeasure;
}

export class RequestViews {
  constructor() {
    this.views = new Map();
  }

  of(name, asked) {
    const known = this.views.get(name);
    if (known && known.asked === asked) return known;
    const view = { asked, scroll: null, isOpen: false, looks: 0 };
    this.views.set(name, view);
    return view;
  }

  look(name, question, cx) {
    if (!question) {
      this.views.delete(name);
      return null;
    }
    const view = this.of(name, question.asked);
    const below = linesBelow(view.scroll);
    if (below === 0) question.see(cx);
    if (below === null) this.lookAgain(view, cx);
    return {
      scroll: view.scroll,
      below,
      height: view.isOpen ? openHeight() : closedHeight,
      isLate: below === null && view.looks >= quickLooks,
      lineHeight,
      open: (cx) => this.open(view, cx),
      moved: (cx) => cx.notify(),
    };
  }

  lookAgain(view, cx) {
    if (view.isWaiting || view.looks >= mostLooks) return;
    Object.assign(view, { isWaiting: true, looks: view.looks + 1 });
    cx.timer.after(timeToLook(view), (cx) => {
      view.isWaiting = false;
      view.scroll ??= ScrollHandle.new();
      cx.notify();
    });
  }

  open(view, cx) {
    if (view.isOpen) this.page(view);
    view.isOpen = true;
    cx.notify();
    cx.timer.after(timeToMeasure, (cx) => cx.notify());
  }

  page({ scroll, asked }) {
    const rows = asked.text.split("\n");
    const heights = heightsOf(rows, Math.round(scroll.content_size().height / lineHeight));
    const shown = (scroll.offset().y + scroll.viewport_size().height) / lineHeight;
    const limit = shown + Math.max(1, scroll.viewport_size().height / lineHeight - overlap);
    const ends = heights.map((_height, index) => heights.slice(0, index + 1).reduce((sum, height) => sum + height, 0));
    const next = ends.findIndex((end) => end > shown + 0.5);
    scroll.scroll_to_item(Math.max(next, ends.findLastIndex((end) => end <= limit)));
  }
}
