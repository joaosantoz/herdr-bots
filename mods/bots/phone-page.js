import { checking, notify } from "herdr";
import { reasonFor } from "./alerts.js";
import { release } from "./bot-lock.js";
import { compareConversations } from "./conversations.js";
import { canReceive, canWrite, groupEvents, groupTitle, isCommand, reserveBot, sendMessage, withoutRecorded } from "./direct-messages.js";
import { isPaused } from "./pause.js";
import { abandonMessages, changeMessage, conversationFile, finishMessage, forgetCopies, hasFile, readFile, readMessages, readSettings, saveFile, startServer } from "./phone-files.js";
import { readTranscript } from "./transcript.js";

const interval = 1000;
const serverInterval = 10000;
const beatInterval = 5000;
const openTime = 15000;
const conversationInterval = 2000;
const longestSending = 60000;
const longestSent = 24 * 60 * 60 * 1000;
const transcriptLines = 400;
const mostCharacters = 200000;
const longestPreview = 120;
const failuresToTell = 3;

const preview = (text) => text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, longestPreview);

export function stateFor(bots, waiting) {
  const reasons = Object.fromEntries(waiting.toReversed().map((item) => [item.bot.name, reasonFor(item)]));
  const isCalm = (bot) => Number(!reasons[bot.name]);
  return {
    paused: isPaused(),
    bots: bots.toSorted((first, second) => isCalm(first) - isCalm(second) || compareConversations(first, second)).map((bot) => ({
      name: bot.name,
      status: bot.status,
      action: bot.action,
      needs: reasons[bot.name] ?? null,
      can_write: canWrite(bot),
      last: bot.last ? { text: preview(bot.last.text), time: bot.last.time, received: bot.last.received } : null,
    })),
  };
}

function itemFor(item) {
  if (item.kind !== "events") return { kind: item.kind, id: item.id, time: item.time, text: item.text };
  return { kind: "steps", id: item.id, time: item.time, title: groupTitle(item), count: item.events.length, failed: item.events.some((event) => event.failed) };
}

export function conversationFor(items, outgoing) {
  let space = mostCharacters;
  const shown = groupEvents(items).map(itemFor);
  const first = shown.findLastIndex((item) => {
    space -= (item.text ?? item.title).length;
    return space < 0;
  });
  const kept = shown.slice(Math.min(first + 1, shown.length - 1));
  return { older: kept.length < shown.length, items: kept, outgoing: outgoing.map(({ id, bot, text, time, state }) => ({ id, bot, text, time, state })) };
}

async function claim(message) {
  try {
    return await changeMessage(message, { state: "sending", sentAt: Date.now() });
  } catch {
    return null;
  }
}

export class PhonePage {
  init(cx, read) {
    this.read = read;
    this.running = false;
    this.sending = new Set();
    this.saved = {};
    this.done = {};
    this.failures = 0;
    if (checking()) return;
    cx.timer.every(interval, (cx) => {
      if (this.running) return;
      this.running = true;
      cx.spawn((cx) => this.follow(cx));
    });
  }

  async follow(cx) {
    try {
      await this.advance(cx);
      this.failures = 0;
    } catch (error) {
      this.failures += 1;
      if (this.failures === failuresToTell) notify({ title: "The phone page has a problem", body: error.message, level: "error" });
    } finally {
      this.running = false;
    }
  }

  isDue(name, time) {
    if (Date.now() - (this.done[name] ?? 0) < time) return false;
    this.done[name] = Date.now();
    return true;
  }

  async save(name, value) {
    const text = JSON.stringify(value);
    if (this.saved[name] === text && (await hasFile(name))) return;
    await saveFile(name, value);
    this.saved[name] = text;
  }

  async advance(cx) {
    const settings = await readSettings();
    if (!settings) return;
    if (!settings.enabled) {
      this.saved = {};
      this.done = {};
      await abandonMessages(await readMessages());
      await forgetCopies();
      return;
    }
    if (this.isDue("server", serverInterval)) await startServer();
    const shown = this.read();
    if (!shown) return;
    const { bots, waiting } = shown;
    await this.save("state.json", stateFor(bots, waiting));
    if (this.isDue("alive", beatInterval)) await saveFile("alive.json", Date.now());
    await this.settle(settings, bots);
    this.deliverWaiting(await readMessages(), bots, cx);
    await this.showOpened(bots);
  }

  async settle(settings, bots) {
    const messages = await readMessages();
    const isLost = (message) => message.time < settings.since || !bots.some((bot) => bot.name === message.bot);
    const isStuck = (message) => message.state === "sending" && !this.sending.has(message.id) && Date.now() - message.sentAt > longestSending;
    const isOld = (message) => message.state === "sent" && Date.now() - message.sentAt > longestSent;
    const replaced = messages.map((message) => message.replaces).filter(Boolean);
    const isReplaced = (message) => replaced.includes(message.id) && ["failed", "unsent"].includes(message.state);
    await abandonMessages(messages.filter(isLost));
    await Promise.all(messages.filter(isStuck).map((message) => changeMessage(message, { state: "failed" })));
    await Promise.all(messages.filter((message) => isOld(message) || isReplaced(message)).map(finishMessage));
  }

  deliverWaiting(messages, bots, cx) {
    bots.filter(canReceive).forEach((bot) => {
      const message = messages.find((candidate) => candidate.bot === bot.name && ["waiting", "sending"].includes(candidate.state));
      if (message?.state !== "waiting" || this.sending.has(message.id)) return;
      this.sending.add(message.id);
      cx.spawn(() => this.deliver(bot, message));
    });
  }

  async deliver({ name }, message) {
    try {
      const bot = reserveBot(name);
      if (!bot) return;
      const claimed = await claim(message);
      if (!claimed) {
        release(bot.turn);
        return;
      }
      const result = await sendMessage(bot, message.text);
      const sent = await changeMessage(claimed, { state: result.code === 0 ? "sent" : "failed" });
      if (sent.state === "sent" && isCommand(sent.text)) await finishMessage(sent);
    } catch (error) {
      notify({ title: `The message from your phone to ${name} may not have arrived`, body: error.message, level: "error" });
    } finally {
      this.sending.delete(message.id);
    }
  }

  async showOpened(bots) {
    const opened = (await readFile("open.json")) ?? {};
    const isOpen = (bot) => Date.now() - (opened[bot.name] ?? 0) < openTime;
    bots.filter((bot) => !isOpen(bot)).forEach((bot) => delete this.saved[conversationFile(bot.name)]);
    if (!this.isDue("conversations", conversationInterval)) return;
    await Promise.all(bots.filter(isOpen).map((bot) => this.showConversation(bot)));
  }

  async showConversation(bot) {
    const items = await readTranscript(bot, transcriptLines);
    const messages = (await readMessages()).filter((message) => message.bot === bot.name);
    const settled = messages.filter((message) => message.state !== "sending");
    const missing = withoutRecorded(settled, items);
    const recorded = settled.filter((message) => !missing.includes(message));
    const outgoing = messages.filter((message) => !recorded.includes(message));
    await Promise.all(recorded.map(finishMessage));
    await this.save(conversationFile(bot.name), conversationFor(items, outgoing));
  }
}
