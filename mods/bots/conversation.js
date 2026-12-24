import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, shared } from "herdr";
import { Board } from "./board.js";
import { BotsChat } from "./chat.js";
import { theme } from "./drawing.js";
import { inboxPanel } from "./inbox-panel.js";
import { Preferences } from "./preferences.js";
import { Questions } from "./questions.js";
import { RoomChat } from "./room.js";
import { Requests, hasJustLeft, onScreen } from "./shortcuts.js";
import { Steady, retryInterval } from "./steady.js";
import { selectedRoom } from "./team.js";
import { TeamView } from "./team-view.js";
import { TerminalGuard } from "./terminal-guard.js";
import { followWidth, inboxCovers, isInboxOpen, isShown, openView } from "./views.js";

const widthOfInbox = 360;
const timeToChangeTab = 150;
const timeToDraw = 100;

const placeOfInbox = () => `${isInboxOpen()} ${inboxCovers()}`;

const placeOfKeys = () => `${shared("bots.selected")} ${openView()}`;

const screens = { team: TeamView, board: Board, settings: Preferences };

export class Conversation extends Steady {
  init(cx) {
    const questions = new Questions(() => cx.notify());
    questions.init(cx);
    this.chat = new BotsChat();
    this.room = new RoomChat();
    this.chat.init(cx, questions, () => this.current() === this.chat);
    this.room.init(cx);
    this.screens = Object.fromEntries(Object.entries(screens).map(([id, Screen]) => [id, new Screen()]));
    Object.values(this.screens).forEach((screen) => screen.init(cx, questions));
    this.inbox = cx.new(inboxPanel(questions));
    this.requests = new Requests();
    this.keysPlace = placeOfKeys();
    this.place = placeOfInbox();
    this.guard = new TerminalGuard();
    cx.timer.every(retryInterval, (cx) => this.keepDrawn(cx));
    cx.timer.every(retryInterval, (cx) => this.guardTerminals(cx));
  }

  guardTerminals(cx) {
    if (!this.guard.follow()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(timeToChangeTab);
      if (isShown("chat")) this.giveKeys();
    });
  }

  current() {
    if (inboxCovers()) return null;
    return this.screens[openView()] ?? (selectedRoom() ? this.room : this.chat);
  }

  draw(cx) {
    cx.spawn((cx) => this.refreshInbox(cx));
    this.keepAtEnd();
    const colors = theme();
    const covers = inboxCovers();
    const screen = this.current();
    if (screen !== this.chat) this.chat.deliverWaiting(cx);
    Object.assign(onScreen, { stop: null, message: false });
    const drawn = screen ? [div().id("screen").flex_1().min_w(0).h_full().child(screen.render(cx))] : [];
    this.followShortcuts(cx);
    return h_flex()
      .id("conversation")
      .size_full()
      .bg(colors.background)
      .on_size_change((size) => followWidth(size.width / (settings().zoom || 1)))
      .children(drawn)
      .when(isInboxOpen(), (element) => element.child(div()
        .id("inbox-panel")
        .h_full()
        .when(covers, (panel) => panel.w_full())
        .when(!covers, (panel) => panel.w(widthOfInbox).flex_none().border_l(1).border_color(colors.border))
        .child(this.inbox)));
  }

  followShortcuts(cx) {
    this.keepKeys(cx);
    const press = onScreen.stop;
    if (this.requests?.take(["stop"]) && press) cx.spawn(async (cx) => press(cx));
  }

  keepKeys(cx) {
    const place = placeOfKeys();
    if (this.keysPlace === place) return;
    this.keysPlace = place;
    if (!hasJustLeft()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(timeToDraw);
      this.giveKeys();
    });
  }

  giveKeys() {
    if (onScreen.message) return this.current()?.message.focus();
    this.takeFocus?.();
  }

  async refreshInbox(cx) {
    await cx.sleep(0);
    if (isInboxOpen()) cx.notify(this.inbox);
  }

  keepAtEnd() {
    if (this.place === placeOfInbox()) return;
    this.place = placeOfInbox();
    const rows = this.current()?.rows;
    if (rows?.isOnScreen && rows.isFollowing()) rows.goToEnd();
  }
}
