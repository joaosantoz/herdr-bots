import { checking, notify } from "herdr";
import { isFromBefore, isOverdue, withoutArrived } from "./arrivals.js";
import { isHeld } from "./bot-lock.js";
import { canReceive, isCommand, reserveBot, sendUnlessTextWaits } from "./direct-messages.js";
import { abandonMessages, changeMessage, conversationFile, finishMessage, forgetCopies, hasFile, readFile, readMessages, readSettings, saveFile, startServer } from "./phone-files.js";
import { refusalOf } from "./phone-text.js";
import { PhoneQuestions } from "./phone-questions.js";
import { boardFor, cardFor, conversationFor, roomFor, roomItems, stateFor } from "./phone-views.js";
import { postMessage, readDeliveries, readMessages as readRoomMessages, readRooms, recipientsOf, roomsVersion } from "./rooms.js";
import { readTask, readTasks, tasksVersion } from "./tasks.js";
import { readBot } from "./team.js";
import { readTranscript } from "./transcript.js";
import { canSendTo, isHeldByText } from "./unsent-text.js";
import { shownName } from "./names.js";

const interval = 1000;
const serverInterval = 10000;
const beatInterval = 5000;
const openTime = 15000;
const conversationInterval = 2000;
const longestSending = 60000;
const arrivalInterval = 2000;
const longestSent = 24 * 60 * 60 * 1000;
const transcriptLines = 400;
const failuresToTell = 3;

const keyOf = ({ bot, room }) => (room ? `room:${room}` : `bot:${bot}`);

const belongsTo = (settings, message) => Boolean(settings?.enabled) && message.time >= settings.since;

async function claim(message) {
  try {
    return await changeMessage(message, { state: "sending", sentAt: Date.now() });
  } catch {
    return null;
  }
}

const tellFailure = ({ room, bot }, reason) => notify({ title: `The message from your phone to ${room ?? shownName(bot)} may not have arrived`, body: reason, level: "error" });

async function recipientsFor(message) {
  try {
    const [rooms, messages] = await Promise.all([readRooms(), readRoomMessages(message.room)]);
    const members = rooms.find((room) => room.name === message.room)?.members ?? [];
    const canGo = belongsTo(await readSettings(), message) && members.length > 0;
    return canGo ? recipientsOf(message.text, members, messages) : [];
  } catch {
    return [];
  }
}

export class PhonePage {
  init(cx, read) {
    this.read = read;
    this.running = false;
    this.sending = new Set();
    this.doubts = new Map();
    this.saved = {};
    this.done = {};
    this.failures = 0;
    this.cache = {};
    this.questions = new PhoneQuestions();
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
      this.cache = {};
      await abandonMessages(await readMessages());
      await forgetCopies();
      return;
    }
    if (this.isDue("server", serverInterval)) await startServer();
    const shown = this.read();
    if (!shown) return;
    const rooms = (await this.unlessSame("rooms", roomsVersion(), readRooms)).map(shown.roomRow);
    await this.save("state.json", stateFor({ ...shown, rooms }));
    if (this.isDue("alive", beatInterval)) await saveFile("alive.json", Date.now());
    const targets = [...shown.bots.map((bot) => keyOf({ bot: bot.name })), ...rooms.map((room) => keyOf({ room: room.name }))];
    await this.settle(settings, targets);
    const emptyRooms = rooms.filter((room) => !room.bots.length).map((room) => keyOf({ room: room.name }));
    this.deliverWaiting(await readMessages(), targets.filter((target) => !emptyRooms.includes(target)), cx);
    await this.questions.deliver(settings, cx, (name) => this.showView(keyOf({ bot: name }), targets));
    await this.showOpened(targets);
  }

  async unlessSame(name, version, read) {
    if (this.cache[name]?.version !== version) this.cache[name] = { version, found: await read() };
    return this.cache[name].found;
  }

  readCurrentTasks() {
    return this.unlessSame("tasks", tasksVersion(), readTasks);
  }

  async settle(settings, targets) {
    const messages = await readMessages();
    const isLost = (message) => message.time < settings.since || !targets.includes(keyOf(message));
    const isOld = (message) => message.state === "sent" && Date.now() - message.sentAt > longestSent;
    const replacementOf = (message) => ["failed", "unsent"].includes(message.state) && messages.find((candidate) => candidate.replaces === message.id);
    await abandonMessages(messages.filter(isLost));
    await this.checkArrivals(messages);
    await Promise.all(messages.filter(isOld).map(finishMessage));
    await Promise.all(messages.filter(replacementOf).map((message) => this.replace(message, replacementOf(message))));
  }

  async checkArrivals(messages) {
    const isAbandoned = ({ sentAt }) => isFromBefore(sentAt) || Date.now() - sentAt > longestSending;
    const isElsewhere = (message) => message.state === "sending" && (this.sending.has(message.id) || !isAbandoned(message));
    const inDoubt = messages.filter((message) => message.state === "sending" && !isElsewhere(message));
    const targets = [...new Set(inDoubt.map(keyOf))].filter((target) => this.isDue(`arrivals ${target}`, arrivalInterval));
    await Promise.all(targets.map((target) => this.checkArrival(target, messages.filter((message) => keyOf(message) === target && !isElsewhere(message)))));
  }

  async checkArrival(target, messages) {
    const inDoubt = messages.filter((message) => message.state === "sending");
    inDoubt.filter(({ id }) => !this.doubts.has(id)).forEach(({ id }) => this.doubts.set(id, Date.now()));
    const late = inDoubt.filter(({ id }) => isOverdue(this.doubts.get(id)));
    const missing = withoutArrived(target, messages, await this.itemsOf(messages[0]).catch(() => []));
    await Promise.all(messages.filter((message) => !missing.includes(message)).map(finishMessage));
    await Promise.all(late.filter((message) => missing.includes(message)).map(async (message) => {
      await changeMessage(message, { state: "failed" });
      tellFailure(message, "Herdr closed while it was going out");
    }));
  }

  async itemsOf({ bot, room }) {
    return room ? roomItems(await readRoomMessages(room)) : readTranscript(readBot(bot), transcriptLines);
  }

  async replace(message, replacement) {
    if (message.state === "failed") await changeMessage(replacement, { place: message.place ?? message.time });
    await finishMessage(message);
  }

  deliverWaiting(messages, targets, cx) {
    targets.forEach((target) => {
      const message = messages.find((candidate) => keyOf(candidate) === target && ["waiting", "sending", "failed"].includes(candidate.state));
      if (message?.state !== "waiting" || this.sending.has(message.id)) return;
      if (message.bot && (isHeld(message.bot) || isHeldByText(message.bot) || !canReceive(readBot(message.bot)))) return;
      this.sending.add(message.id);
      cx.spawn(() => this.deliver(message));
    });
  }

  async deliver(message) {
    try {
      const refusal = refusalOf(message);
      if (refusal) {
        await changeMessage(message, { state: "failed" });
        tellFailure(message, `It was not sent. ${refusal}`);
        return;
      }
      if (message.bot && !(await canSendTo(readBot(message.bot)))) return;
      const claimed = await claim(message);
      if (!claimed) return;
      await (message.room ? this.deliverToRoom(claimed) : this.deliverToBot(claimed));
    } catch (error) {
      tellFailure(message, error.message);
    } finally {
      this.sending.delete(message.id);
    }
  }

  async deliverToBot(message) {
    const settings = await readSettings();
    const bot = belongsTo(settings, message) ? reserveBot(message.bot) : null;
    if (!bot) {
      await changeMessage(message, { state: "waiting", sentAt: undefined });
      return;
    }
    const result = await sendUnlessTextWaits(bot, message.text);
    if (!result) {
      await changeMessage(message, { state: "waiting", sentAt: undefined });
      return;
    }
    const sent = await changeMessage(message, { state: result.code === 0 ? "sent" : "failed" });
    if (sent.state === "failed") tellFailure(sent, result.stderr.trim());
    if (sent.state === "sent" && isCommand(sent.text)) await finishMessage(sent);
  }

  async deliverToRoom(message) {
    const recipients = await recipientsFor(message);
    if (!recipients.length) {
      await changeMessage(message, { state: "waiting", sentAt: undefined });
      return;
    }
    try {
      await postMessage(message.room, "", message.text, 0, recipients);
    } catch (error) {
      await changeMessage(message, { state: "failed" });
      throw error;
    }
    await changeMessage(message, { state: "sent" });
  }

  async showOpened(targets) {
    if (!this.isDue("conversations", conversationInterval)) return;
    const opened = Object.entries((await readFile("open.json")) ?? {}).filter(([, time]) => Date.now() - time < openTime).map(([key]) => key);
    await Promise.all(opened.map((key) => this.showView(key, targets)));
  }

  async showView(key, targets) {
    const [kind, name] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    const views = { bot: () => this.showConversation(name), room: () => this.showRoom(name), board: async () => boardFor(await this.readCurrentTasks()), card: () => this.showCard(Number(name)) };
    if (!views[kind] || (["bot", "room"].includes(kind) && !targets.includes(key))) return;
    await this.save(conversationFile(key), await views[kind]());
  }

  async outgoingTo(target, items) {
    const messages = (await readMessages()).filter((message) => keyOf(message) === target);
    const settled = messages.filter((message) => message.state !== "sending");
    const missing = withoutArrived(target, settled, items);
    const recorded = settled.filter((message) => !missing.includes(message));
    await Promise.all(recorded.map(finishMessage));
    return messages.filter((message) => !recorded.includes(message));
  }

  async showConversation(name) {
    const [items, asked] = await Promise.all([readTranscript(readBot(name), transcriptLines), this.questions.shown(readBot(name))]);
    return { ...conversationFor(items, await this.outgoingTo(keyOf({ bot: name }), items)), ...asked };
  }

  async showRoom(name) {
    const [messages, deliveries] = await this.unlessSame(keyOf({ room: name }), roomsVersion(), () => Promise.all([readRoomMessages(name), readDeliveries(name)]));
    const items = roomItems(messages);
    return roomFor(items, deliveries, await this.outgoingTo(keyOf({ room: name }), items));
  }

  async showCard(id) {
    const task = (await this.readCurrentTasks()).find((candidate) => candidate.id === id);
    return task ? cardFor(task, await this.unlessSame(`card:${id}`, tasksVersion(), () => readTask(id))) : { missing: true };
  }
}
