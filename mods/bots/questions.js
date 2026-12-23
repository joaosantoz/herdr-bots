import { notify, shared, window } from "herdr";
import { answerDraft, readDraft, saveDraft } from "./drafts.js";
import { answerQuestion, isOwnMark, isSame, readQuestion, waitForQuestion } from "./question.js";
import { readBot, selectedBot, selectedRoom } from "./team.js";
import { isInboxOpen, isShown } from "./views.js";
import { prove, proveNow } from "./whole-request.js";

const timeToRead = 1000;
const timeToRedraw = timeToRead + 50;

const answering = new Set();
const left = new Map();

export const markOf = (question) => (question ? JSON.stringify([question.text, question.options.filter((option) => !option.free).map((option) => option.label)]) : null);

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
    const { question, notice } = this.entries.get(bot.name) ?? {};
    if (question) left.set(bot.address, { time: Date.now(), question: isAnswering(bot) ? null : question, notice });
    this.entries.delete(bot.name);
  }

  check(bot, entry, cx) {
    const { question } = entry;
    entry.proof = null;
    if (!question) return;
    cx.spawn(async (cx) => {
      const found = await prove(bot, question).catch(() => ({ proof: "partial", notes: [] }));
      if (entry.question !== question) return;
      Object.assign(entry, found);
      this.redraw(cx);
    });
  }

  replace(bot, entry, question, notice, cx) {
    if (entry.question) left.set(bot.address, { time: Date.now(), question: null });
    Object.assign(entry, { question, notice, tried: null, mustRead: true, readFrom: null, isUnknown: false });
    this.check(bot, entry, cx);
  }

  finish(bot, entry, { outcome, question }, index, text, cx) {
    const current = this.entries.get(bot.name);
    if (outcome === "changed" && current) current.notice = outcome;
    if (outcome === "answered" && isOwnMark(entry.question, question, index)) return Object.assign(entry, { question, tried: null });
    if (outcome === "answered" && readDraft(answerDraft(bot.name))?.question === markOf(entry.question)) saveDraft(answerDraft(bot.name), null);
    if (outcome === "ignored" && isSame(entry.question, question)) return Object.assign(entry, { notice: outcome, tried: text ? null : index });
    return this.replace(bot, entry, question, outcome === "answered" ? null : outcome, cx);
  }

  shown(entry, cx) {
    if (!entry.question) return null;
    if (entry.mustRead && !entry.readFrom) {
      entry.readFrom = Date.now();
      cx.timer.after(timeToRedraw, (cx) => this.redraw(cx));
    }
    return { ...entry.question, notice: entry.notice, notes: entry.notes, tried: entry.tried, isPartial: entry.proof === "partial", isReady: this.isReady(entry) };
  }

  isReady(entry) {
    return entry.proof === "whole" && (!entry.mustRead || (Boolean(entry.readFrom) && !isRecent(entry.readFrom)));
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
    const before = left.get(bot.address);
    const wasShown = Boolean(before) && isRecent(before.time);
    const entry = { key, question: null, proof: null, notes: [], notice: null, tried: null, mustRead: wasShown, readFrom: null, read: false, readAt: 0, onRead };
    this.entries.set(bot.name, entry);
    cx.spawn(async (cx) => {
      try {
        entry.question = await waitForQuestion(bot);
        entry.isUnknown = !entry.question;
        if (wasShown && before.question && (before.notice === "changed" || !isSame(before.question, entry.question))) entry.notice = "changed";
      } finally {
        entry.read = true;
      }
      if (this.entries.get(bot.name) !== entry) return;
      this.check(bot, entry, cx);
      entry.onRead?.();
      this.redraw(cx);
    });
    return null;
  }

  readShown(cx) {
    const shown = [...this.entries].map(([name, entry]) => ({ bot: readBot(name), entry })).filter(({ bot, entry }) => this.canReadAgain(bot, entry));
    const [next] = shown.sort((one, other) => one.entry.readAt - other.entry.readAt);
    if (next) cx.spawn((cx) => this.readAgain(next.bot, next.entry, cx));
  }

  canReadAgain(bot, entry) {
    return entry.read && !entry.reading && keyOf(bot) === entry.key && bot.status === "blocked" && !isAnswering(bot) && isOnScreen(bot.name);
  }

  async readAgain(bot, entry, cx) {
    const { question } = entry;
    Object.assign(entry, { reading: true, readAt: Date.now() });
    try {
      const latest = await readQuestion(bot);
      if (!latest && !question && !entry.isUnknown) {
        entry.isUnknown = true;
        this.redraw(cx);
      }
      if (!latest || isAnswering(bot) || entry.question !== question || isSame(latest, question)) return;
      this.replace(bot, entry, latest, question ? "changed" : null, cx);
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

  async isStillWhole(bot, { question, notes }) {
    const found = await proveNow(bot, question);
    return found.proof === "whole" && found.notes.join() === notes.join();
  }

  freeOption(bot) {
    const entry = this.entries.get(bot.name);
    if (bot.status !== "blocked" || isAnswering(bot) || entry?.proof !== "whole") return -1;
    return entry.question?.options.findIndex((option) => option.free) ?? -1;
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
        const result = await answerQuestion(bot, entry.question, index, text, () => this.isStillWhole(bot, entry));
        if (result.outcome === "partial") entry.proof = "partial";
        if (result.outcome !== "partial") this.finish(bot, entry, result, index, text, cx);
        if (result.outcome !== "answered") onFailure?.();
      } catch (error) {
        onFailure?.();
        notify({ title: `Couldn't answer ${bot.name}`, body: error.message, level: "error" });
      } finally {
        answering.delete(bot.address);
      }
      this.redraw(cx);
    });
  }

  isUnknown(bot) {
    return this.entries.get(bot.name)?.isUnknown === true;
  }

  asked(bot) {
    return this.entries.get(bot.name)?.question;
  }
}
