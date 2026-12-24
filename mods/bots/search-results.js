import { div, svg } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { avatar } from "./avatar.js";
import { openTask } from "./board.js";
import { theme } from "./drawing.js";
import { chooseFound } from "./found.js";
import { isSearchable, wordsIn } from "./matching.js";
import { searchMessages } from "./search.js";
import { readBot, selectBot, selectRoom, shortTime } from "./team.js";
import { showView } from "./views.js";
import { shownName } from "./names.js";

const typingPause = 250;
const hitsShown = 3;
const longestSearch = 10000;
const markdownSigns = /[!-/:-@[-`{-~]/g;

const openers = {
  bot: ({ key }, hit) => {
    chooseFound(key, hit);
    selectBot(key);
  },
  room: ({ key }, hit) => {
    chooseFound(`#${key}`, hit);
    selectRoom(key);
  },
  task: ({ key }, hit) => {
    showView("board");
    openTask(key, hit.inRequest);
  },
};

const icons = { room: "mods/bots/art/room.svg", task: "mods/bots/art/board.svg" };

const escaped = (text) => text.replace(markdownSigns, "\\$&");

function excerptText(id, { text, marked }) {
  const position = (index) => escaped(text.slice(0, index)).length;
  return marked.reduce((element, { start, end }) => element.highlight_range(position(start), position(end), theme().selection), TextView.markdown(id, escaped(text)).raw_html(false));
}

export class SearchResults {
  constructor() {
    this.key = "";
    this.groups = [];
    this.opened = new Set();
    this.searching = false;
    this.running = null;
    this.started = 0;
    this.applied = 0;
    this.stale = false;
    this.error = null;
  }

  isActive() {
    return this.key !== "";
  }

  message(namesFound) {
    if (this.error) return `Couldn't search the messages: ${this.error}`;
    if (namesFound || this.groups.length) return null;
    return this.searching ? "Searching" : "Nothing found";
  }

  follow(text, names, cx) {
    const words = wordsIn(text);
    const key = isSearchable(words) ? words.join(" ") : "";
    this.names = names;
    if (key === this.key) return;
    this.key = key;
    this.running = null;
    this.words = words;
    this.error = null;
    this.opened.clear();
    this.searching = key !== "";
    if (!key) {
      this.groups = [];
      return;
    }
    cx.timer.after(typingPause, (cx) => {
      if (this.key === key) this.refresh(cx);
    });
  }

  refresh(cx) {
    if (!this.isActive()) return;
    this.stale = true;
    if (this.running?.key !== this.key) this.start(cx, longestSearch);
  }

  start(cx, limit) {
    const run = { key: this.key, searches: 0 };
    this.running = run;
    this.stale = true;
    cx.spawn(async (cx) => {
      while (this.stale && this.running === run && this.key === run.key) {
        this.watch(run, limit, cx);
        await this.search(run, cx);
      }
      if (this.running === run) this.running = null;
    });
  }

  watch(run, limit, cx) {
    const search = ++run.searches;
    cx.timer.after(limit, (cx) => {
      if (this.running === run && this.key === run.key && run.searches === search) this.start(cx, limit * 2);
    });
  }

  async search(run, cx) {
    const { words, names } = this;
    this.stale = false;
    const number = ++this.started;
    const result = await searchMessages(words, names).then((groups) => ({ groups, error: null }), (error) => ({ groups: [], error: error.message }));
    if (this.key !== run.key || number < this.applied) return;
    this.applied = number;
    this.groups = result.groups;
    this.error = result.error;
    this.searching = false;
    cx.notify();
  }

  mark(group) {
    if (group.kind === "bot") return avatar(readBot(group.name), 18);
    return svg(icons[group.kind]).size(14).flex_none().text_color(theme().muted);
  }

  hit(group, hit, index) {
    const colors = theme();
    const id = `${group.id}-hit-${index}`;
    return v_flex()
      .id(id)
      .px(10)
      .py(6)
      .gap(2)
      .flex_none()
      .rounded(9)
      .cursor_pointer()
      .role("button")
      .hover((style) => style.bg(colors.hover))
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click(() => openers[group.kind](group, hit))
      .child(div().text_size(11).text_color(colors.dim).child(shortTime(hit.time)))
      .child(div().min_w(0).text_size(12).text_color(colors.muted).child(excerptText(`${id}-text`, hit.excerpt)));
  }

  moreButton(group) {
    const colors = theme();
    return div()
      .id(`${group.id}-more`)
      .px(10)
      .py(4)
      .flex_none()
      .text_size(12)
      .text_color(colors.dim)
      .cursor_pointer()
      .hover((style) => style.text_color(colors.foreground))
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => {
        this.opened.add(group.id);
        cx.notify();
      })
      .child("Show more");
  }

  group(group) {
    const shown = this.opened.has(group.id) ? group.hits : group.hits.slice(0, hitsShown);
    return v_flex()
      .flex_none()
      .pt(10)
      .child(h_flex()
        .px(10)
        .pb(2)
        .gap(8)
        .items_center()
        .child(this.mark(group))
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(theme().foreground).child(group.kind === "bot" ? shownName(group.name) : group.name)))
      .children(shown.map((hit, index) => this.hit(group, hit, index)))
      .when(shown.length < group.hits.length, (element) => element.child(this.moreButton(group)));
  }

  render() {
    return this.groups.map((group) => this.group(group));
  }
}
