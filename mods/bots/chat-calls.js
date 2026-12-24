import { shared } from "herdr";
import { callIn, endChatCall, nameSince, openChatCall, readOpenCalls, userName } from "./calls.js";
import { userWroteSince } from "./turns.js";

const isAfter = (time) => (item) => Date.parse(item.time) > time;

export class ChatCalls {
  constructor() {
    this.open = null;
    this.kept = new Map();
    this.searched = new Map();
  }

  async load() {
    const calls = await readOpenCalls();
    this.open ??= new Map(calls.filter(({ place }) => place === "chat").map(({ bot, message, since }) => [bot, { id: message, time: since }]));
  }

  async wasAnswered(bot, call, items) {
    const isLater = isAfter(Date.parse(call.time));
    if (items.some((item) => item.kind === "mine" && isLater(item))) return true;
    if (!items.length || !isLater(items[0]) || this.searched.get(bot.name) === call.id) return false;
    const answered = await userWroteSince(shared("bots.agents")?.[bot.name], bot, new Date(call.time));
    this.searched.set(bot.name, call.id);
    return answered;
  }

  async follow(bot, items) {
    if (!userName()) return;
    if (!this.open) await this.load();
    const open = this.open.get(bot.name);
    if (open && (await this.wasAnswered(bot, open, items))) {
      await endChatCall(bot.name, open.id);
      this.open.delete(bot.name);
    }
    const answered = items.findLastIndex((item) => item.kind === "mine");
    const place = items.findLastIndex((item, index) => index > answered && item.kind === "reply" && !item.unfinished && isAfter(nameSince())(item) && callIn(item.text));
    if (place < 0 || this.kept.get(bot.name) === items[place].id) return;
    const { id, time, text } = items[place];
    const isKept = await openChatCall(bot.name, { id, time, text: callIn(text), isCut: answered < 0 });
    if (!isKept) return;
    this.kept.set(bot.name, id);
    this.open.set(bot.name, { id, time });
  }
}
