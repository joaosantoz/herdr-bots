import { Board } from "./board.js";
import { BotsChat } from "./chat.js";
import { Inbox } from "./inbox.js";
import { Preferences } from "./preferences.js";
import { Questions } from "./questions.js";
import { RoomChat } from "./room.js";
import { selectedRoom } from "./team.js";
import { TeamView } from "./team-view.js";
import { openView } from "./views.js";

const screens = { team: TeamView, board: Board, inbox: Inbox, settings: Preferences };

export class Conversation {
  init(cx) {
    const questions = new Questions();
    this.chat = new BotsChat();
    this.room = new RoomChat();
    this.chat.init(cx, questions);
    this.room.init(cx);
    this.screens = Object.fromEntries(Object.entries(screens).map(([id, Screen]) => [id, new Screen()]));
    Object.values(this.screens).forEach((screen) => screen.init(cx, questions));
  }

  render(cx) {
    const screen = this.screens[openView()];
    if (screen) {
      this.chat.deliverWaiting(cx);
      return screen.render(cx);
    }
    if (!selectedRoom()) return this.chat.render(cx);
    this.chat.deliverWaiting(cx);
    return this.room.render(cx);
  }
}
