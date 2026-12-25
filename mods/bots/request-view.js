import { ScrollHandle } from "gpui-base";
import { settings } from "herdr";

const lineHeight = 20;
const closedHeight = 220;
const roomForTheRest = 440;
const timeToMeasure = 50;
const timeToScroll = 500;
const quickLooks = 20;
const mostLooks = 80;
const timeToLookSlowly = 1000;
const overlap = 2;

const zoom = () => Number(settings().zoom) || 1;

const refusals = /^(no|cancel|reject|deny|no, (cancel|exit|keep planning|disable external imports|and tell \w+ what to do differently|deny access|deny creation|reject this change))( \(esc\))?$/i;

export const refuses = ({ label, description }) => refusals.test(`${label} ${description ?? ""}`.trim());

function openHeight() {
  const available = globalThis.window?.viewport_size?.().height ?? 0;
  return Math.max(closedHeight, available / zoom() - roomForTheRest);
}

function linesBelow(scroll) {
  if (!scroll) return null;
  const { height } = scroll.viewport_size();
  const below = scroll.content_size().height - scroll.offset().y - height;
  if (!height || !Number.isFinite(below)) return null;
  return below > 1 ? Math.ceil(below / lineHeight) : 0;
}

function timeToLook({ scroll, looks }) {
  if (!scroll) return 1;
  return looks > quickLooks ? timeToLookSlowly : timeToMeasure;
}

export class RequestViews {
  constructor() {
    this.views = new Map();
  }

  of(name, { asked, place }) {
    const known = this.views.get(name);
    if (known && known.place === place) return known;
    const view = { asked, place, scroll: null, isOpen: false, looks: 0, mark: null };
    this.views.set(name, view);
    return view;
  }

  look(name, question, cx) {
    if (!question) {
      this.views.delete(name);
      return null;
    }
    const view = this.of(name, question);
    const below = linesBelow(view.scroll);
    if (below === 0) question.see(cx);
    if (below === null) this.lookAgain(view, cx);
    return {
      scroll: view.scroll,
      below,
      height: view.isOpen ? openHeight() : closedHeight,
      isLate: below === null && view.looks >= quickLooks,
      lineHeight,
      mark: view.mark,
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
    if (view.isOpen || openHeight() === closedHeight) this.page(view);
    view.isOpen = true;
    cx.notify();
    const { mark } = view;
    cx.timer.after(timeToMeasure, (cx) => cx.notify());
    cx.timer.after(timeToScroll, (cx) => {
      if (view.mark !== mark) return;
      view.mark = null;
      cx.notify();
    });
  }

  page(view) {
    const { scroll, asked } = view;
    const height = scroll.viewport_size().height;
    const last = scroll.content_size().height - lineHeight;
    const next = scroll.offset().y + height + Math.max(lineHeight, height - overlap * lineHeight) - lineHeight;
    view.mark = Math.max(0, Math.min(last, next));
    scroll.scroll_to_item(asked.text.split("\n").length);
  }
}
