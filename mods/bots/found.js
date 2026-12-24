import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify, setShared, shared } from "herdr";
import { theme } from "./drawing.js";
import { notice, solidButton } from "./pieces.js";

const highlightTime = 2500;

const chosen = () => shared("bots.found") ?? { token: 0, key: null };

export const chooseFound = (key, { id, time, source = null }) => setShared("bots.found", { token: Date.now(), key, id, time, source });

export class FoundMessage {
  constructor(rows, readAround) {
    this.rows = rows;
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
      this.rows.goToEnd();
      cx.notify();
      return;
    }
    this.past = past;
    this.highlighted = target;
    this.rows.goTo(place);
    cx.notify();
    cx.timer.after(highlightTime, (cx) => {
      if (this.highlighted !== target) return;
      this.highlighted = null;
      cx.notify();
    });
  }

  mark(item, element, bottom = 6) {
    if (!this.isHighlighted(item)) return element;
    const background = div().w_full().max_w(744).h_full().rounded(12).bg(theme().selected);
    return v_flex()
      .relative()
      .w_full()
      .flex_none()
      .child(h_flex().absolute().top(-8).bottom(bottom).left(0).right(0).justify_center().px(12).child(background))
      .child(element);
  }

  notices(showLatest) {
    if (!this.past) return [];
    return [notice("You are reading older messages", solidButton("show-latest", "Back to the latest").on_click((_event, cx) => showLatest(cx)))];
  }
}
