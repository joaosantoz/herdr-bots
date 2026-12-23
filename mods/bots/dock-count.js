import { setBadge } from "herdr";
import { alertsAreOn } from "./alerts.js";

export class DockCount {
  constructor(waiting) {
    this.waiting = waiting;
    this.shown = undefined;
  }

  follow() {
    const count = alertsAreOn() ? this.waiting.items().length : 0;
    this.show(count ? String(count) : null);
  }

  show(text) {
    if (this.shown === text) return;
    this.shown = text;
    setBadge(text);
  }

  close() {
    this.show(null);
  }
}
