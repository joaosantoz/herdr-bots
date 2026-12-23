import { window } from "herdr";

export const retryInterval = 300;

export class Steady {
  unfinished = false;

  keepDrawn(cx) {
    if (window()?.visible === false) return;
    const screen = this.current();
    if (this.unfinished) {
      screen?.rows?.stopMeasuring();
      screen?.recover?.();
      cx.notify();
      return;
    }
    if (screen?.rows?.advance()) cx.notify();
  }

  render(cx) {
    this.unfinished = true;
    const element = this.draw(cx);
    this.current()?.rows?.finish();
    this.unfinished = false;
    return element;
  }
}
