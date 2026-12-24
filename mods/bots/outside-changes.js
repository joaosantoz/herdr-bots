import { checking } from "herdr";
import { followLastMessage } from "./messages.js";
import { announce, readLastChange } from "./tasks.js";

const interval = 2000;

export class OutsideChanges {
  init(cx) {
    this.last = null;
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
      followLastMessage(last.message);
    } finally {
      this.reading = false;
    }
  }
}
