import { setBadge } from "herdr";
import { alertsAreOn } from "./alerts.js";

export class DockCount {
  constructor() {
    this.shown = undefined;
  }

  follow(count) {
    this.show(count && alertsAreOn() ? String(count) : null);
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
