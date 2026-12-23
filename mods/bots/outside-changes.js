import { checking } from "herdr";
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
      if (last !== this.last) announce();
      this.last = last;
    } finally {
      this.reading = false;
    }
  }
}
