import { notify } from "herdr";
import { answerQuestion, waitForQuestion } from "./question.js";

const answering = new Set();

const keyOf = (bot) => `${bot.address} ${bot.since} ${bot.action}`;

export const isAnswering = (bot) => answering.has(bot.address);

export class Questions {
  constructor() {
    this.entries = new Map();
  }

  follow(bot, cx, onRead) {
    if (bot.status !== "blocked") {
      this.entries.delete(bot.name);
      return null;
    }
    const key = keyOf(bot);
    const known = this.entries.get(bot.name);
    if (known?.key === key) return known.question;
    const entry = { key, question: null, read: false };
    this.entries.set(bot.name, entry);
    cx.spawn(async (cx) => {
      try {
        entry.question = await waitForQuestion(bot);
      } finally {
        entry.read = true;
      }
      if (this.entries.get(bot.name) !== entry) return;
      onRead?.();
      cx.notify();
    });
    return null;
  }

  retry(name) {
    const entry = this.entries.get(name);
    if (entry?.read && !entry.question) this.entries.delete(name);
  }

  freeOption(bot) {
    if (bot.status !== "blocked" || isAnswering(bot)) return -1;
    return this.entries.get(bot.name)?.question?.options.findIndex((option) => option.free) ?? -1;
  }

  answer(bot, index, text, cx, onFailure) {
    const entry = this.entries.get(bot.name);
    if (!entry?.question || isAnswering(bot)) return;
    answering.add(bot.address);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        entry.question = await answerQuestion(bot, entry.question, index, text);
      } catch (error) {
        onFailure?.();
        notify({ title: `Couldn't answer ${bot.name}`, body: error.message, level: "error" });
      } finally {
        answering.delete(bot.address);
      }
      cx.notify();
    });
  }
}
