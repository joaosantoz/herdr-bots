import { notify, setShared, shared, theme } from "herdr";
import { notice, solidButton } from "./pieces.js";

const highlightTime = 2500;

const chosen = () => shared("bots.found") ?? { token: 0, key: null };

export const chooseFound = (key, { id, time, source = null }) => setShared("bots.found", { token: Date.now(), key, id, time, source });

export class FoundMessage {
  constructor(scroll, readAround) {
    this.scroll = scroll;
    this.readAround = readAround;
    this.token = chosen().token;
    this.leave();
  }

  leave() {
    this.target = null;
    this.past = null;
    this.highlighted = null;
  }

  follow(key) {
    const found = chosen();
    if (found.token === this.token || found.key !== key) return false;
    this.token = found.token;
    this.leave();
    this.target = found;
    return true;
  }

  holdsPosition() {
    return Boolean(this.target || this.past || this.highlighted);
  }

  isHighlighted(item) {
    return this.highlighted?.id === item.id && this.highlighted.time === item.time;
  }

  placeIn(items, target) {
    return items.findIndex((item) => item.id === target.id && item.time === target.time);
  }

  async readPast(target) {
    try {
      return await this.readAround(target);
    } catch (error) {
      if (this.target === target) this.target = null;
      throw error;
    }
  }

  async show(items, cx) {
    const target = this.target;
    if (!target) return;
    const past = this.placeIn(items, target) < 0 ? await this.readPast(target) : null;
    if (this.target !== target) return;
    this.target = null;
    const place = this.placeIn(past ?? items, target);
    if (place < 0) {
      notify({ title: "Couldn't find this message", body: "It is no longer in the saved conversation", level: "error" });
      this.scroll.scroll_to_item(items.length);
      cx.notify();
      return;
    }
    this.past = past;
    this.highlighted = target;
    this.scroll.scroll_to_item(place);
    cx.notify();
    cx.timer.after(highlightTime, (cx) => {
      if (this.highlighted !== target) return;
      this.highlighted = null;
      cx.notify();
    });
  }

  mark(item, element) {
    return element.when(this.isHighlighted(item), (row) => row.bg(theme().selected));
  }

  notices(showLatest) {
    if (!this.past) return [];
    return [notice("You are reading older messages", solidButton("show-latest", "Back to the latest").on_click((_event, cx) => showLatest(cx)))];
  }
}
