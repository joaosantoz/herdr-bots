import { notify, shared, window } from "herdr";
import { answerDraft, readDraft, saveDraft, timesForgotten } from "./drafts.js";
import { answerQuestion, isOnlyTyped, isOwnMark, isSame, readQuestion, waitForQuestion } from "./question.js";
import { readBot, selectedBot, selectedRoom } from "./team.js";
import { isInboxOpen, isShown } from "./views.js";
import { refuses } from "./request-view.js";
import { prove, proveNow, unproven } from "./whole-request.js";
import { shownName } from "./names.js";

const timeToTryAgain = ({ tries }) => (tries > 3 ? 5000 : 2000);
const timeToRead = 1000;
const timeToRedraw = timeToRead + 50;

const answering = new Set();
const left = new Map();
const seen = new Map();
const sent = new Map();

export const markOf = (question) => (question ? JSON.stringify([question.text, question.options.filter((option) => !option.free).map((option) => option.label)]) : null);

const keyOf = (bot) => `${bot.address} ${bot.since} ${bot.action}`;

const seenKey = (question, { ids }) => (ids.length ? JSON.stringify([ids, question.signature]) : null);

const isProvenOther = (one, other) => one.ids.length === 1 && other.ids.length === 1 && other.ids[0] !== one.ids[0];

const isSameRequest = (one, other) => one.ids.length === 1 && other.ids.join() === one.ids.join();

function sentBy({ name }) {
  const kept = sent.get(name);
  return kept?.times === timesForgotten(answerDraft(name)) ? kept : null;
}

function sentTo(bot, question) {
  const { address, text, index, asked } = sentBy(bot) ?? {};
  return asked && address === bot.address && (isSame(asked, question) || isOnlyTyped(asked, question, index)) ? text : null;
}

function dropSent(bot) {
  if (sent.get(bot.name)?.address === bot.address) sent.delete(bot.name);
}

function forgetSent(bot, question, found) {
  const kept = sent.get(bot.name);
  if (kept && (!sentTo(bot, question) || isProvenOther(kept, found))) dropSent(bot);
}

function forgetTaken(bot) {
  if (!["blocked", "starting", "unknown"].includes(bot.status)) dropSent(bot);
}

export function answerInDoubt(bot) {
  const kept = sentBy(bot);
  return kept && bot.status !== "unknown" && kept.address !== bot.address ? kept.text : null;
}

export const dismissAnswer = (name) => sent.delete(name);

export async function whileAnswering({ address }, work) {
  if (answering.has(address)) return { outcome: "changed" };
  answering.add(address);
  try {
    return await work();
  } finally {
    answering.delete(address);
  }
}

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
    if (!entry.isMissing) entry.proof = null;
    if (!question) return;
    cx.spawn(async (cx) => {
      Object.assign(entry, { isProving: true, tries: (entry.tries ?? 0) + 1 });
      const found = await prove(bot, question).catch(() => unproven);
      Object.assign(entry, { isProving: false, checkedAt: Date.now() });
      if (entry.question !== question) return;
      forgetSent(bot, question, found);
      Object.assign(entry, { isMissing: false }, found, { hasSeen: seen.get(bot.address) === seenKey(question, found) });
      this.redraw(cx);
    });
  }

  replace(bot, entry, question, notice, cx) {
    if (entry.question) left.set(bot.address, { time: Date.now(), question: null });
    Object.assign(entry, { question, countdown: undefined, place: {}, notice, tried: null, mustRead: true, readFrom: null, hasSeen: false, isUnknown: false, isMissing: false, tries: 0 });
    this.check(bot, entry, cx);
  }

  finish(bot, entry, { outcome, question, isOther }, index, text, cx) {
    const current = this.entries.get(bot.name);
    if (outcome === "changed" && current) current.notice = outcome;
    if (outcome === "answered" && isOwnMark(entry.question, question, index)) return Object.assign(entry, { question, tried: null });
    if (outcome === "answered" && readDraft(answerDraft(bot.name))?.question === markOf(entry.question)) saveDraft(answerDraft(bot.name), null);
    if (outcome === "unsure" && !isOther) return sent.set(bot.name, { times: timesForgotten(answerDraft(bot.name)), address: bot.address, text, index, asked: entry.question, ids: entry.ids });
    if (outcome === "answered" || isOther) dropSent(bot);
    if (isOther) return this.replace(bot, entry, question, entry.ids.length ? "changed" : "ignored", cx);
    if (outcome === "ignored" && isSame(entry.question, question)) return Object.assign(entry, { notice: outcome, tried: text ? null : index });
    return this.replace(bot, entry, question, outcome === "answered" ? null : outcome, cx);
  }

  shown(bot, entry, cx) {
    if (!entry.question) return null;
    if (entry.mustRead && !entry.readFrom) {
      entry.readFrom = Date.now();
      cx.timer.after(timeToRedraw, (cx) => this.redraw(cx));
    }
    const typed = sentTo(bot, entry.question);
    return { ...entry.question, asked: entry.question, countdown: entry.countdown === undefined ? entry.question.countdown : entry.countdown, place: entry.place, approves: entry.approves, hasSeen: entry.hasSeen, see: (cx) => this.see(bot, entry, cx), notice: typed && entry.notice !== "ignored" ? "unsure" : entry.notice, notes: entry.notes, unknown: entry.unknown, tried: entry.tried, typed, isPartial: entry.proof === "partial", isMissing: Boolean(entry.isMissing), isReady: this.isReady(entry) };
  }

  see(bot, entry, cx) {
    if (entry.hasSeen || entry.proof !== "whole") return;
    entry.hasSeen = true;
    this.hasNewEnd = true;
    const key = seenKey(entry.question, entry);
    if (key) seen.set(bot.address, key);
    cx.timer.after(1, (cx) => this.redraw(cx));
  }

  isHeld(entry, index) {
    return entry.approves && !entry.hasSeen && !refuses(entry.question.options[index]);
  }

  isReady(entry) {
    return entry.proof === "whole" && (!entry.mustRead || (Boolean(entry.readFrom) && !isRecent(entry.readFrom)));
  }

  follow(bot, cx, onRead) {
    if (bot.status !== "blocked" || bot.hidesBox) {
      this.leave(bot);
      seen.delete(bot.address);
      forgetTaken(bot);
      return null;
    }
    const key = keyOf(bot);
    const known = this.entries.get(bot.name);
    if (known?.key === key) {
      if (onRead && !known.read) known.onRead = onRead;
      return this.shown(bot, known, cx);
    }
    this.leave(bot);
    const before = left.get(bot.address);
    const wasShown = Boolean(before) && isRecent(before.time);
    const entry = { key, question: null, place: {}, proof: null, approves: true, hasSeen: false, ids: [], notes: [], unknown: [], notice: null, tried: null, mustRead: wasShown, readFrom: null, read: false, readAt: 0, onRead };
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
    if (this.hasNewEnd) this.redraw(cx);
    this.hasNewEnd = false;
    this.tellDoubts(cx);
    const shown = [...this.entries].map(([name, entry]) => ({ bot: readBot(name), entry })).filter(({ bot, entry }) => this.canReadAgain(bot, entry));
    const [next] = shown.sort((one, other) => one.entry.readAt - other.entry.readAt);
    if (next) cx.spawn((cx) => this.readAgain(next.bot, next.entry, cx));
  }

  tellDoubts(cx) {
    [...sent].forEach(([name, kept]) => {
      const bot = readBot(name);
      forgetTaken(bot);
      if (kept.isTold || !answerInDoubt(bot)) return;
      sent.set(name, { ...kept, isTold: true });
      notify({ title: `Can't tell if ${shownName(name)} got your answer`, body: `Its terminal closed. What you wrote is in the chat with ${shownName(name)}.`, level: "error" });
      this.redraw(cx);
    });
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
      if (!latest || isAnswering(bot) || entry.question !== question) return;
      if (isSame(latest, question)) {
        this.keepCountdown(entry, latest, cx);
        if (entry.isMissing && !entry.isProving && Date.now() - entry.checkedAt >= timeToTryAgain(entry)) this.check(bot, entry, cx);
        return;
      }
      this.replace(bot, entry, latest, question ? "changed" : null, cx);
      this.redraw(cx);
    } catch {
      return;
    } finally {
      entry.reading = false;
    }
  }

  keepCountdown(entry, { countdown }, cx) {
    if ((entry.countdown === undefined ? entry.question.countdown : entry.countdown) === countdown) return;
    entry.countdown = countdown;
    this.redraw(cx);
  }

  retry(name) {
    const entry = this.entries.get(name);
    if (entry?.read && !entry.question) this.entries.delete(name);
  }

  async proofNow(bot, entry) {
    const { question, notes, ids } = entry;
    const found = await proveNow(bot, question);
    entry.unknown = found.unknown;
    const isLate = !entry.approves && !ids.length;
    const isTheSame = found.notes.join() === notes.join() && (isLate || found.ids.join() === ids.join());
    return found.proof === "whole" && !isTheSame ? "changed" : found.proof;
  }

  async settled(bot, entry, text, result) {
    if (!text || result.outcome !== "answered" || !isSame(entry.question, result.question)) return result;
    return isSameRequest(entry, await proveNow(bot, result.question)) ? { ...result, outcome: "unsure" } : result;
  }

  async isOther(bot, entry, { outcome, question }) {
    if (outcome === "unsure") return isProvenOther(entry, await proveNow(bot, question));
    if (outcome !== "ignored" || !isSame(entry.question, question)) return false;
    return !isSameRequest(entry, await proveNow(bot, question));
  }

  freeOption(bot) {
    const entry = this.entries.get(bot.name);
    if (bot.status !== "blocked" || isAnswering(bot) || entry?.proof !== "whole") return -1;
    const free = entry.question?.options.findIndex((option) => option.free) ?? -1;
    return free >= 0 && this.isHeld(entry, free) ? -1 : free;
  }

  answer(bot, asked, index, text, cx, onFailure) {
    const entry = this.entries.get(bot.name);
    if (!entry?.question || isAnswering(bot) || !this.isReady(entry) || (asked.asked ?? asked) !== entry.question || this.isHeld(entry, index)) {
      onFailure?.();
      this.redraw(cx);
      return;
    }
    answering.add(bot.address);
    entry.notice = null;
    this.redraw(cx);
    cx.spawn(async (cx) => {
      try {
        const result = await this.settled(bot, entry, text, await answerQuestion(bot, entry.question, index, text, () => this.proofNow(bot, entry)));
        if (result.outcome === "partial") entry.proof = "partial";
        if (result.outcome !== "partial") this.finish(bot, entry, { ...result, isOther: await this.isOther(bot, entry, result) }, index, text, cx);
        if (!["answered", "unsure"].includes(result.outcome)) onFailure?.();
      } catch (error) {
        onFailure?.();
        notify({ title: `Couldn't answer ${shownName(bot.name)}`, body: error.message, level: "error" });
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
