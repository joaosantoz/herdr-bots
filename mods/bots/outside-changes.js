import { checking } from "herdr";
import { followLastMessage } from "./messages.js";
import { followOrders, forgetStarted } from "./bot-orders.js";
import { announce, readLastChange } from "./tasks.js";
import { announceNotes } from "./team-notes.js";

const interval = 2000;

export class OutsideChanges {
  init(cx) {
    this.last = null;
    this.notes = null;
    this.reading = false;
    if (checking()) return;
    cx.timer.every(interval, (cx) => {
      if (this.reading) return;
      this.reading = true;
      cx.spawn(() => this.follow());
    });
  }

  async follow() {
    try {
      const last = await readLastChange();
      if (last.work !== this.last) announce();
      this.last = last.work;
      if (last.notes !== this.notes) announceNotes();
      this.notes = last.notes;
      followLastMessage(last.message);
      forgetStarted();
      if (last.has_orders) await followOrders();
    } finally {
      this.reading = false;
    }
  }
}
