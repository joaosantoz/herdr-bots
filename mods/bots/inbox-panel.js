import { View } from "gpui-kit";
import { whileDrawing } from "./drawing.js";
import { Inbox } from "./inbox.js";
import { Steady, retryInterval } from "./steady.js";
import { isInboxOpen } from "./views.js";

class InboxScreen extends Steady {
  init(cx, questions) {
    this.inbox = new Inbox();
    this.inbox.init(cx, questions);
    cx.timer.every(retryInterval, (cx) => {
      if (isInboxOpen()) this.keepDrawn(cx);
    });
  }

  current() {
    return this.inbox;
  }

  draw(cx) {
    return this.inbox.render(cx);
  }
}

export const inboxPanel = (questions) => class extends View {
  init(_props, cx) {
    this.screen = new InboxScreen();
    this.screen.init(cx, questions);
  }

  render(cx) {
    return whileDrawing(() => this.screen.render(cx));
  }
};
