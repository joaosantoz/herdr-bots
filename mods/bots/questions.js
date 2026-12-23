import { notify, shared, window } from "herdr";
import { answerQuestion, hasSameWords, isSame, readAgain, waitForQuestion } from "./question.js";
import { readBot, selectedBot, selectedRoom } from "./team.js";
import { isInboxOpen, isShown } from "./views.js";

const timeToRead = 1000;

const answering = new Set();
const leftAt = new Map();

const keyOf = (bot) => `${bot.address} ${bot.since} ${bot.action}`;

export const isAnswering = (bot) => answering.has(bot.address);

const isRecent = (time) => Math.abs(Date.now() - time) < timeToRead;

function isOnScreen(name) {
  if (window()?.visible === false || shared("bots.expanded") === true) return false;
  return isInboxOpen() || (isShown("chat") && !selectedRoom() && selectedBot() === name);
}

export class Questions {
  constructor(refresh) {
    this.refresh = refresh;
    this.entries = new Map();
  }

  init(cx) {
    cx.timer.every(timeToRead, (cx) => this.readShown(cx));
  }

  redraw(cx) {
    cx.notify();
    this.refresh?.();
  }

  leave(bot) {
    if (this.entries.get(bot.name)?.question) leftAt.set(bot.address, Date.now());
    this.entries.delete(bot.name);
  }

  replace(bot, entry, question, notice) {
    const isNew = !hasSameWords(entry.question, question);
    if (isNew && entry.question) leftAt.set(bot.address, Date.now());
    Object.assign(entry, { question, notice }, isNew && { mustRead: true, readFrom: null });
  }

  shown(entry, cx) {
    if (!entry.question) return null;
    if (entry.mustRead && !entry.readFrom) {
      entry.readFrom = Date.now();
      cx.timer.after(timeToRead, (cx) => this.redraw(cx));
    }
    return { ...entry.question, notice: entry.notice, tried: entry.tried, isReady: this.isReady(entry) };
  }

  isReady(entry) {
    return !entry.mustRead || (Boolean(entry.readFrom) && !isRecent(entry.readFrom));
  }

  follow(bot, cx, onRead) {
    if (bot.status !== "blocked") {
      this.leave(bot);
      return null;
    }
    const key = keyOf(bot);
    const known = this.entries.get(bot.name);
    if (known?.key === key) {
      if (onRead && !known.read) known.onRead = onRead;
      return this.shown(known, cx);
    }
    this.leave(bot);
    const entry = { key, question: null, notice: null, tried: null, mustRead: false, readFrom: null, read: false, onRead };
    this.entries.set(bot.name, entry);
    cx.spawn(async (cx) => {
      try {
        entry.question = await waitForQuestion(bot);
        entry.mustRead = isRecent(leftAt.get(bot.address) ?? 0);
      } finally {
        entry.read = true;
      }
      if (this.entries.get(bot.name) !== entry) return;
      entry.onRead?.();
      this.redraw(cx);
    });
    return null;
  }

  readShown(cx) {
    for (const [name, entry] of this.entries) {
      const bot = readBot(name);
      if (entry.read && !entry.reading && keyOf(bot) === entry.key && bot.status === "blocked" && !isAnswering(bot) && isOnScreen(name)) cx.spawn((cx) => this.readAgain(bot, entry, cx));
    }
  }

  async readAgain(bot, entry, cx) {
    const { question } = entry;
    entry.reading = true;
    try {
      const latest = await readAgain(bot, question);
      if (isAnswering(bot) || entry.question !== question || isSame(latest, question)) return;
      this.replace(bot, entry, latest, question ? "changed" : null);
      this.redraw(cx);
    } catch {
      return;
    } finally {
      entry.reading = false;
    }
  }

  retry(name) {
    const entry = this.entries.get(name);
    if (entry?.read && !entry.question) this.entries.delete(name);
  }

  freeOption(bot) {
    if (bot.status !== "blocked" || isAnswering(bot)) return -1;
    return this.entries.get(bot.name)?.question?.options.findIndex((option) => option.free) ?? -1;
  }

  answer(bot, asked, index, text, cx, onFailure) {
    const entry = this.entries.get(bot.name);
    if (!entry?.question || isAnswering(bot) || !this.isReady(entry) || !isSame(asked, entry.question)) {
      onFailure?.();
      return;
    }
    answering.add(bot.address);
    entry.notice = null;
    this.redraw(cx);
    cx.spawn(async (cx) => {
      try {
        const { outcome, question } = await answerQuestion(bot, entry.question, index, text);
        this.replace(bot, entry, question, outcome === "answered" ? null : outcome);
        entry.tried = outcome === "ignored" && !text ? index : null;
        if (outcome === "changed") onFailure?.();
      } catch (error) {
        onFailure?.();
        notify({ title: `Couldn't answer ${bot.name}`, body: error.message, level: "error" });
      } finally {
        answering.delete(bot.address);
      }
      this.redraw(cx);
    });
  }

  asked(bot) {
    return this.entries.get(bot.name)?.question;
  }
}
