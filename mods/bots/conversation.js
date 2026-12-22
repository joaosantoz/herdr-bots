import { BotsChat } from "./chat.js";
import { RoomChat } from "./room.js";
import { selectedRoom } from "./team.js";

export class Conversation {
  init(cx) {
    this.chat = new BotsChat();
    this.room = new RoomChat();
    this.chat.init(cx);
    this.room.init(cx);
  }

  render(cx) {
    if (!selectedRoom()) return this.chat.render(cx);
    this.chat.deliverWaiting(cx);
    return this.room.render(cx);
  }
}
