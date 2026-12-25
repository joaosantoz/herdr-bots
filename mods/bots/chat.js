import { div, svg } from "gpui-kit";
import { ScrollHandle, TextareaState, h_flex, v_flex } from "gpui-base";
import { notify, run, settings, shared } from "herdr";
import { agentButton } from "./agent.js";
import { withActions } from "./actions.js";
import { avatar } from "./avatar.js";
import { theme } from "./drawing.js";
import { worksIn } from "./places.js";
import { release } from "./bot-lock.js";
import { stopOf } from "./bot-orders.js";
import { BotMessages } from "./bot-messages.js";
import { ChatImages } from "./chat-images.js";
import { descriptionRequest } from "./description.js";
import { canWrite, eventTitle, groupEvents, groupTitle, isCommand, isHeldByFailed, reserveBot, sendUnlessTextWaits, withAnswers } from "./direct-messages.js";
import { chatDraft, giveBack, keepDraft, readDraft, saveDraft, timesForgotten } from "./drafts.js";
import { FoundMessage, chooseFound } from "./found.js";
import { nameWithTag } from "./group-view.js";
import { identityOf, uncheckedOf } from "./known-folders.js";
import { MemoryView } from "./memory.js";
import { messageCard } from "./message-card.js";
import { arcGap } from "./motions.js";
import { endDoubts, forgetArrived, forgetOldBot, forgetOldSent, freeAbandoned, identify, namesInDoubt, namesWithSent, outgoingQueues, overdueDoubts, saveOutgoing } from "./outgoing.js";
import { typedNames, withCurrentNames } from "./labels.js";
import { bubble, centered, heightOfDay, heightOfTime, messageField, notice, quietButton, restoreText, roundButton, solidButton, submittedText, timed, timedReply } from "./pieces.js";
import { messageKeys, onScreen } from "./shortcuts.js";
import { ProfileView, describeButton } from "./profile.js";
import { drawnProfile, readDescribed } from "./profiles.js";
import { askInChat } from "./returning-view.js";
import { RowWindow, heightOfText } from "./row-window.js";
import { heightOfQuote, quoteInField, quoteInMessage, replyAction } from "./quote-view.js";
import { quoteOf, readQuote, saveQuote, sentText } from "./quotes.js";
import { doubtCard, questionCard, unknownNotice } from "./question-card.js";
import { linesOf } from "./older-lines.js";
import { OlderMessages, aboveIn, heightOfStart, startOfConversation, withSign } from "./older-messages.js";
import { answerInDoubt, dismissAnswer } from "./questions.js";
import { messageRequest } from "./requests.js";
import { placeOf, readNear } from "./saved.js";
import { botsRoot, hiddenNotice, interruptBot, isFree, memoryPath, readBot, selectedBot, shortTime, startBot, statusLabels, writesSilently } from "./team.js";
import { RequestViews } from "./request-view.js";
import { isSilent, silentNotice } from "./silent-starts.js";
import { showTerminal } from "./terminal-guard.js";
import { nextChange, readConverted, readTranscript, transcriptsChanged } from "./transcript.js";
import { isHeldByText, terminalWait } from "./unsent-text.js";
import { inboxButton } from "./views.js";
import { ignoredStop, stopNotice, waysToStop } from "./stops.js";
import { terminalNotice, wayToContinue } from "./waits.js";
import { shownName } from "./names.js";

const transcriptLines = 400;
const firstRetry = 2000;
const longestRetry = 30000;

const timeToCheckSent = 30000;

const foldersToFollow = (name) => [...new Set([name, ...Object.keys(shared("bots.agents") ?? {})])].map((bot) => `${botsRoot()}/${bot}`);

const spaceAbove = 12;
const heightOfEvents = 34;

const heightOfMessage = (item, previous) => heightOfDay(item, previous) + (item.kind === "events" ? heightOfEvents : heightOfText(item.text ?? "") + heightOfQuote(item) + heightOfTime);

const heightOfRow = (item, previous) => (item.kind === "start" ? heightOfStart : heightOfMessage(item, previous));

const waitsToGo = (message) => ["waiting", "sending"].includes(message.state);

const terminalReasons = { stopped: "Waits: the message that you stopped may be in the text box of the terminal", text: "Waits for text not sent in the terminal", unread: "Waits: can't see the text box in the terminal. A menu may be open there" };

const checkReasons = { folder: "Waits: can't check the folder of the bot. The app tries again by itself", database: "Waits: can't read the app's database. The app tries again by itself" };

const widthBesideName = 46;
const widthOfLetter = 8;
const widestKept = 150;

function offlineNotice(name) {
  const stop = stopOf(name);
  return stop ? `${shownName(stop.author)} stopped ${shownName(name)}, ${shortTime(stop.time)}: ${stop.reason}` : `${shownName(name)} is offline`;
}

export class BotsChat {
  init(cx, questions, isOnScreen = () => true) {
    this.questions = questions;
    this.requests = new RequestViews();
    this.isOnScreen = isOnScreen;
    this.name = null;
    this.isBehind = false;
    this.readings = 0;
    this.shownReading = 0;
    this.forgotten = {};
    this.items = [];
    this.loaded = false;
    this.checked = new Set();
    this.lastCheckOfSent = Date.now();
    this.filled = null;
    this.status = null;
    this.error = null;
    this.expanded = new Set();
    this.hovered = null;
    this.confirmed = null;
    this.memory = new MemoryView();
    this.memory.init((name, text, cx) => this.request(name, text, null, cx));
    this.showMemory = false;
    this.profile = new ProfileView();
    this.profile.init((name, cx) => this.askDescription(name, cx));
    this.showProfile = false;
    this.scroll = ScrollHandle.new();
    this.rows = new RowWindow(this.scroll, heightOfRow, { top: spaceAbove, followsEnd: true });
    this.messages = new BotMessages();
    this.images = new ChatImages();
    this.found = new FoundMessage(this.rows, async (target) => {
      const source = target.source ?? (await placeOf(readBot(target.key).folder, target));
      if (!source) return [];
      const items = await readNear(readBot(target.key), source);
      return this.withMessages(target.key, items, [items.at(-1)?.time ?? "", target.time].sort().at(-1));
    });
    this.older = new OlderMessages(this.rows, () => this.olderReader(this.name), (cx) => this.reload(this.name, cx));
    this.message = TextareaState.new({ placeholder: "Message", rows: 1 });
    this.message.set_auto_grow(1, 8);
    this.message.on("submit", (event, cx) => this.submit(event, cx));
    this.message.on("change", (_event, cx) => cx.notify());
    cx.timer.every(1500, (cx) => {
      this.checkArrivals(cx);
      this.deliverWaiting(cx);
      this.clearOldNotice(cx);
      if (this.loaded && writesSilently(readBot(this.name))) cx.spawn((cx) => this.followChange(this.name, cx));
      if (this.showProfile) cx.spawn((cx) => this.profile.models.refresh(cx));
    });
  }

  get outgoing() {
    return outgoingQueues();
  }

  atEnd() {
    return this.rows.isFollowing();
  }

  async withMessages(name, items, end) {
    if (items.length) await this.messages.refresh(items[0].time);
    return groupEvents(this.messages.placedIn(name, withAnswers(items), end));
  }

  olderReader(name) {
    const lines = linesOf(readBot(name));
    return {
      ...lines,
      compose: async (parts, newer, isLatest) => {
        const items = await lines.compose(parts, newer);
        return this.withMessages(name, items, isLatest ? undefined : items.at(-1)?.time);
      },
    };
  }

  async load(name, cx) {
    this.readings += 1;
    const reading = this.readings;
    const follow = !this.loaded || this.isFollowing();
    const items = await this.withMessages(name, await readTranscript(readBot(name), transcriptLines, readConverted));
    await forgetOldBot(readBot(name));
    const isShown = () => this.name === name && reading >= this.shownReading;
    if (isShown()) await this.older.followLive(items);
    forgetArrived(name, items);
    if (!isShown()) return;
    this.shownReading = reading;
    this.items = items;
    this.loaded = true;
    this.error = null;
    if (follow && !this.holdsPosition()) this.rows.goToEnd();
    cx.notify();
    await this.found.show(items, cx);
  }

  holdsPosition() {
    return this.found.holdsPosition() || this.older.holdsPosition();
  }

  isFollowing() {
    return !this.holdsPosition() && this.atEnd();
  }

  showLatest(cx) {
    this.found.leave();
    this.older.leave();
    this.rows.goToEnd();
    cx.notify();
  }

  followFound(name) {
    if (!this.found.follow(name)) return false;
    this.older.leave();
    this.showMemory = false;
    this.showProfile = false;
    return this.loaded;
  }

  async reload(name, cx) {
    try {
      await this.load(name, cx);
    } catch (error) {
      this.error = error.message;
      cx.notify();
    }
  }

  async followChange(name, cx) {
    this.isBehind = !this.isOnScreen() && !this.outgoingOf(name).some((message) => message.sentAt);
    if (!this.isBehind) await this.reload(name, cx);
  }

  readAgain(name, cx) {
    this.isBehind = false;
    cx.spawn((cx) => this.reload(name, cx));
  }

  followStatus(bot) {
    if (this.status === bot.status) return false;
    this.status = bot.status;
    return this.loaded;
  }

  open(name, cx) {
    this.name = name;
    this.items = [];
    this.rows.clear();
    this.loaded = false;
    this.isBehind = false;
    this.error = null;
    this.showProfile = false;
    this.questions.retry(name);
    this.found.leave();
    this.older.leave();
    this.message.focus();
    const draft = readDraft(chatDraft(name)) ?? "";
    const opening = {};
    this.opening = opening;
    this.filled = null;
    cx.spawn(async (cx) => {
      await null;
      if (this.opening !== opening) return;
      restoreText(this.message, draft);
      this.filled = name;
      let watched;
      let wait = firstRetry;
      const failed = (error) => {
        if (this.opening !== opening) return;
        this.error = error.message;
        cx.notify();
      };
      while (this.opening === opening) {
        const folders = foldersToFollow(name);
        watched ??= nextChange(folders).finally(() => (watched = null));
        const changed = transcriptsChanged(folders, watched);
        changed.catch(() => {});
        await this.followChange(name, cx).catch(failed);
        try {
          await changed;
          wait = firstRetry;
        } catch (error) {
          failed(error);
          await cx.sleep(wait);
          wait = Math.min(wait * 2, longestRetry);
        }
      }
    });
  }

  submit(event, cx) {
    if (event.shift) return;
    this.send(submittedText(this.message), cx);
  }

  send(text, cx) {
    const bot = readBot(this.name);
    const freeOption = this.questions.freeOption(bot);
    if (text && freeOption >= 0) {
      this.clearMessage();
      this.answer(bot, this.questions.asked(bot), freeOption, text, cx);
      return;
    }
    if (!text || !this.canWrite(bot)) return;
    this.showMemory = false;
    this.showProfile = false;
    this.clearMessage();
    this.enqueue(bot.name, text, null, this.takeQuote(text));
    this.showLatest(cx);
  }

  clearMessage() {
    this.message.set_value("");
    saveDraft(chatDraft(this.name), null);
  }

  takeQuote(text) {
    const quote = isCommand(text) ? null : readQuote(chatDraft(this.name));
    if (quote) saveQuote(chatDraft(this.name), null);
    return quote;
  }

  reply(bot, item, cx) {
    saveQuote(chatDraft(bot.name), quoteOf(item, item.kind === "mine" ? "User" : item.from ?? bot.name));
    this.message.focus();
    cx.notify();
  }

  cancelQuote(cx) {
    saveQuote(chatDraft(this.name), null);
    cx.notify();
  }

  bubble(item) {
    return bubble(item, item.quote && quoteInMessage(item.id, item.quote, (quote, cx) => {
      chooseFound(this.name, quote);
      cx.notify();
    }));
  }

  enqueue(name, text, source, quote = null) {
    const message = { kind: "pending", id: `message-${Date.now()}`, time: new Date().toISOString(), text, source, state: "waiting", sentAt: 0, folder: null, ...(quote && { quote }) };
    this.outgoing[name] = [...this.outgoingOf(name), message];
    saveOutgoing();
    identify(message, readBot(name).folder);
    return message;
  }

  request(name, text, source, cx) {
    if (!this.canWrite(readBot(name))) return null;
    const follow = this.name === name && this.isFollowing();
    const message = this.enqueue(name, text, source);
    if (follow) this.rows.goToEnd();
    cx.notify();
    return message;
  }

  askDescription(name, cx) {
    if (this.outgoingOf(name).some((message) => message.text === descriptionRequest)) return;
    this.request(name, descriptionRequest, null, cx);
  }

  toggleProfile(cx) {
    this.showProfile = !this.showProfile;
    this.showMemory = false;
    if (this.showProfile) this.profile.open(this.name, cx);
    cx.notify();
  }

  requestAbout(name, item) {
    return this.outgoingOf(name).find((message) => message.source === item.id);
  }

  remember(name, item, cx) {
    const key = `remember-${item.id}`;
    if (this.confirmed === key || this.requestAbout(name, item)) return;
    if (this.request(name, messageRequest(memoryPath(readBot(name)), item.text), item.id, cx)) this.confirm(key, cx);
  }

  copy(item, cx) {
    cx.write_to_clipboard(item.kind === "reply" ? withCurrentNames(item.text) : typedNames(item.text));
    this.confirm(`copy-${item.id}`, cx);
  }

  confirm(key, cx) {
    this.confirmed = key;
    cx.notify();
    cx.timer.after(1500, (cx) => {
      if (this.confirmed !== key) return;
      this.confirmed = null;
      cx.notify();
    });
  }

  hover(id, hovered, cx) {
    if (!hovered && this.hovered !== id) return;
    this.hovered = hovered ? id : null;
    cx.notify();
  }

  outgoingOf(name) {
    return this.outgoing[name] ?? [];
  }

  checkArrivals(cx) {
    freeAbandoned();
    forgetOldSent();
    this.namesToCheck().filter((name) => !this.checked.has(name)).forEach((name) => {
      this.checked.add(name);
      cx.spawn((cx) => this.checkArrival(readBot(name), cx));
    });
  }

  namesToCheck() {
    if (Date.now() - this.lastCheckOfSent < timeToCheckSent) return namesInDoubt();
    this.lastCheckOfSent = Date.now();
    return [...new Set([...namesInDoubt(), ...namesWithSent()])];
  }

  async checkArrival(bot, cx) {
    const overdue = overdueDoubts(bot.name);
    const items = await readTranscript(bot, transcriptLines).catch(() => []);
    await forgetOldBot(bot);
    forgetArrived(bot.name, items);
    endDoubts(bot.name, overdue).forEach(() => notify({ title: `Your message to ${shownName(bot.name)} may not have arrived`, body: "Herdr closed while it was going out", level: "error" }));
    this.checked.delete(bot.name);
    cx.notify();
  }

  deliverWaiting(cx) {
    Object.keys(this.outgoing).forEach((name) => {
      const message = this.outgoing[name].find((candidate) => candidate.state !== "sent");
      const bot = message?.state === "waiting" && !isHeldByText(name) ? reserveBot(name) : null;
      if (!bot) return;
      message.state = "sending";
      message.sentAt = 0;
      message.attempt = bot.turn.id;
      cx.spawn((cx) => this.deliver(bot, message, cx));
    });
  }

  async belongsTo(bot, message) {
    const folder = await identityOf(bot.folder);
    if (folder) message.folder ??= folder;
    return Boolean(folder) && message.folder === folder;
  }

  async deliver(bot, message, cx) {
    const isCurrent = () => message.attempt === bot.turn.id && message.state !== "removed";
    const isInLine = () => this.outgoingOf(bot.name).includes(message);
    if (!(await this.belongsTo(bot, message))) {
      release(bot.turn);
      if (isCurrent()) message.state = "waiting";
      await forgetOldBot(bot);
      cx.notify();
      return;
    }
    const begin = () => {
      if (!isCurrent() || !isInLine()) throw new Error("Another part of the app took this message");
      message.sentAt = Date.now();
      saveOutgoing();
    };
    const result = await sendUnlessTextWaits(bot, sentText(message), begin).catch((error) => ({ code: 1, stderr: error.message }));
    release(bot.turn);
    if (!isCurrent() || (!message.sentAt && !isInLine())) return;
    if (!result) {
      message.state = "waiting";
      cx.notify();
      return;
    }
    message.state = result.code === 0 ? "sent" : "failed";
    if (message.state === "failed") notify({ title: `Your message to ${shownName(bot.name)} may not have arrived`, body: result.stderr.trim(), level: "error" });
    if (message.state === "sent" && isCommand(message.text)) this.outgoing[bot.name] = this.outgoingOf(bot.name).filter((candidate) => candidate !== message);
    saveOutgoing();
    cx.notify();
  }

  interrupt(bot) {
    const wasSent = (message) => message.state !== "waiting" && message.sentAt > 0;
    return interruptBot(bot, () => [...this.items, ...this.outgoingOf(bot.name).filter(wasSent)].at(-1));
  }

  canWrite(bot) {
    return canWrite(bot);
  }

  scrollToEnd(name) {
    if (this.name !== name || this.holdsPosition()) return;
    this.rows.goToEnd();
  }

  answer(bot, asked, index, text, cx) {
    this.questions.answer(bot, asked, index, text, cx, () => {
      if (!text) return;
      giveBack(chatDraft(bot.name), text);
      if (this.name === bot.name) restoreText(this.message, readDraft(chatDraft(bot.name)));
    });
  }

  toggle(id, cx) {
    this.rows.holdStill();
    if (!this.expanded.delete(id)) this.expanded.add(id);
    cx.notify();
  }

  eventLine(id, title, extra, expandable) {
    const colors = theme();
    return h_flex()
      .id(id)
      .py(3)
      .gap(8)
      .items_center()
      .text_size(13)
      .text_color(colors.muted)
      .when(expandable, (element) => element
        .cursor_pointer()
        .hover((style) => style.text_color(colors.foreground))
        .on_click((_event, cx) => this.toggle(id, cx)))
      .child(div().min_w(0).truncate().child(title))
      .children(extra)
      .when(expandable, (element) => element.child(svg(`mods/workspace-chrome/chevron-${this.expanded.has(id) ? "down" : "right"}.svg`).size(12).flex_none().text_color(colors.dim)));
  }

  event(item) {
    const colors = theme();
    const extra = [
      item.changes && div().flex_none().text_color(colors.done).child(`+${item.changes.added}`),
      item.changes && div().flex_none().text_color(colors.blocked).child(`-${item.changes.removed}`),
      item.failed && div().flex_none().text_color(colors.blocked).child("failed"),
    ].filter(Boolean);
    return v_flex()
      .min_w(0)
      .child(this.eventLine(item.id, eventTitle(item), extra, Boolean(item.detail)))
      .when(this.expanded.has(item.id), (element) => element.child(div()
        .id(`detail-${item.id}`)
        .my(4)
        .p(12)
        .max_h(260)
        .overflow_y_scroll()
        .rounded(10)
        .bg(colors.raised)
        .text_size(12)
        .font_family(settings().font_family)
        .text_color(colors.muted)
        .child(item.detail)));
  }

  keyOf(group) {
    return group.events.map((item) => `group-${item.id}`).find((key) => this.expanded.has(key)) ?? group.id;
  }

  events(group) {
    if (group.events.length === 1) return this.event(group.events[0]);
    const colors = theme();
    const key = this.keyOf(group);
    const hidden = group.events.length - 1;
    const more = div().flex_none().text_color(colors.dim).child(`and ${hidden} more ${hidden === 1 ? "step" : "steps"}`);
    return v_flex()
      .min_w(0)
      .child(this.eventLine(key, groupTitle(group), [more], true))
      .when(this.expanded.has(key), (element) => element.child(v_flex()
        .min_w(0)
        .ml(4)
        .pl(14)
        .border_l(1)
        .border_color(colors.border)
        .children(group.events.map((item) => this.event(item)))));
  }

  tryAgain(message, cx) {
    message.state = "waiting";
    saveOutgoing();
    cx.notify();
  }

  removeOutgoing(name, message, cx) {
    message.state = "removed";
    this.outgoing[name] = this.outgoingOf(name).filter((candidate) => candidate !== message);
    saveOutgoing();
    cx.notify();
  }

  pending(bot, item) {
    const colors = theme();
    const waiting = isHeldByFailed(this.outgoingOf(bot.name), item) ? "Waits for the message above, which may not have arrived" : "Will be delivered when the bot is ready";
    const isNext = this.outgoingOf(bot.name).find((candidate) => candidate.state !== "sent") === item;
    const checkReason = checkReasons[uncheckedOf(bot.name)];
    const reason = isNext && waitsToGo(item) ? checkReason ?? terminalReasons[terminalWait(bot.name)] : null;
    const waitsForTerminal = Boolean(reason) && !checkReason;
    const way = waitsForTerminal ? wayToContinue(bot.name) : null;
    const labels = { waiting, checking: "Checking if it arrived before Herdr closed", failed: "May not have arrived", ...(reason && { waiting: reason, sending: reason }) };
    return v_flex()
      .gap(4)
      .child(this.bubble(item))
      .when(Boolean(labels[item.state]), (element) => element.child(h_flex()
        .justify_end()
        .items_center()
        .gap(12)
        .child(div().text_size(11).text_color(item.state === "failed" ? colors.blocked : colors.dim).child(labels[item.state] ?? ""))
        .when(Boolean(way), (line) => line.child(quietButton(`continue-${item.id}`, way?.label ?? "", () => way.press())))
        .when(waitsForTerminal, (line) => line.child(quietButton(`terminal-${item.id}`, "Open terminal", () => showTerminal(bot.address))))
        .when(item.state === "failed", (line) => line
          .child(quietButton(`retry-${item.id}`, "Try again", (cx) => this.tryAgain(item, cx)))
          .child(quietButton(`remove-${item.id}`, "Remove", (cx) => this.removeOutgoing(bot.name, item, cx))))));
  }

  copyAction(item) {
    const id = `copy-${item.id}`;
    const copied = this.confirmed === id;
    return { id, icon: copied ? "check" : "copy", label: copied ? "Copied" : "Copy", enabled: true, press: (cx) => this.copy(item, cx) };
  }

  rememberAction(bot, item) {
    const id = `remember-${item.id}`;
    const request = this.requestAbout(bot.name, item);
    const asked = this.confirmed === id || Boolean(request);
    const shown = asked && request?.state !== "failed";
    return { id, icon: shown ? "check" : "remember", label: shown ? "Asked to remember" : "Remember", enabled: this.canWrite(bot) && !asked, press: (cx) => this.remember(bot.name, item, cx) };
  }

  row(bot, item, previous) {
    if (item.kind === "start") return startOfConversation();
    if (item.kind === "events") return timed(item, previous, this.events(item)).pb(14);
    const views = { mine: () => this.images.under(item.id, this.bubble(item), (row) => row.justify_end()), pending: () => this.pending(bot, item), reply: () => this.images.under(item.id, timedReply(item)), message: () => messageCard(item, this.expanded.has(item.id), (cx) => this.toggle(item.id, cx)) };
    const actions = item.kind === "pending" ? [this.copyAction(item)] : [replyAction(item, this.canWrite(bot), (cx) => this.reply(bot, item, cx)), this.copyAction(item), this.rememberAction(bot, item)];
    return this.found.mark(item, timed(item, previous, withActions(views[item.kind](), this.hovered === item.id, actions)))
      .id(`row-${item.id}`)
      .pb(14)
      .on_hover((hovered, cx) => this.hover(item.id, hovered, cx));
  }

  activity(bot) {
    const colors = theme();
    return centered(h_flex()
      .gap(10)
      .py(arcGap)
      .items_center()
      .child(avatar(bot, 28, undefined, worksIn(bot, "chat")))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(colors.muted).child(bot.action ?? statusLabels[bot.status])));
  }

  empty(bot) {
    const colors = theme();
    const { role, description } = readDescribed(bot.name);
    const summary = role ?? (description ? null : "No conversation yet");
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(24)
      .items_center()
      .justify_center()
      .gap(14)
      .child(avatar(bot, 88, undefined, worksIn(bot, "chat")))
      .child(div().text_size(16).font_semibold().text_color(colors.foreground).child(shownName(bot.name)))
      .when(Boolean(summary), (element) => element.child(div().max_w(420).text_center().text_size(13).text_color(colors.muted).child(summary ?? "")))
      .when(Boolean(description), (element) => element.child(div()
        .id("empty-description")
        .max_w(420)
        .max_h(200)
        .overflow_y_scroll()
        .text_center()
        .text_size(13)
        .text_color(colors.foreground)
        .child(description ?? "")))
      .when(!description && this.canWrite(bot), (element) => element.child(describeButton(bot, (cx) => this.askDescription(bot.name, cx))));
  }

  recover() {
    if (this.filled !== this.name) this.name = null;
  }

  followWheel({ delta }, cx) {
    this.rows.followScroll(cx);
    if (!this.found.holdsPosition()) this.older.follow(delta.y > 0, () => this.items, cx);
  }

  timeline(bot) {
    const isPast = Boolean(this.found.past) || this.older.holdsPosition();
    const active = !isPast && (bot.status === "working" || bot.status === "starting");
    const items = this.found.past ?? this.older.withStart([...(this.older.past ?? this.items), ...(isPast ? [] : this.outgoingOf(bot.name))]);
    this.rows.choose(items);
    return withSign(v_flex()
      .id(`timeline-${bot.name}`)
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .on_scroll_wheel((event, cx) => this.followWheel(event, cx))
      .children(this.rows.draw((item, index) => this.row(bot, item, aboveIn(items, index)), div().min_h(1).flex_none().when(active, (element) => element.child(this.activity(bot))))), this.older);
  }

  questionNotice(bot) {
    if (bot.hidesBox) return hiddenNotice(bot.name);
    return this.questions.isUnknown(bot) ? unknownNotice(bot.name) : `${shownName(bot.name)} needs you`;
  }

  blockedNotice(bot, question, view) {
    if (question) return questionCard(bot, question, view, { label: "Open terminal", press: () => showTerminal(bot.address) }, null, (index, cx) => this.answer(bot, question, index, null, cx));
    return notice(isSilent(bot) ? silentNotice(bot.name) : this.questionNotice(bot), solidButton("open-terminal", "Open terminal").on_click(() => showTerminal(bot.address)));
  }

  saysWhyItWaits(name) {
    const next = this.outgoingOf(name).find((message) => message.state !== "sent");
    return Boolean(next) && waitsToGo(next) && Boolean(terminalWait(name));
  }

  noticeOf(bot) {
    return isFree(bot) && !this.saysWhyItWaits(bot.name) ? terminalNotice(bot.name) : null;
  }

  clearOldNotice(cx) {
    if (!this.noticed || this.noticeOf(readBot(this.noticed))) return;
    this.noticed = null;
    cx.notify();
  }

  stopNotices(bot) {
    if (!ignoredStop(bot)) return [];
    const [again, open] = waysToStop(bot.name);
    return [notice(stopNotice(bot.name), h_flex().flex_none().gap(12).items_center()
      .child(quietButton(open.id, open.label, () => open.press()))
      .child(solidButton(again.id, again.label).on_click((_event, cx) => cx.spawn(() => again.press()))))];
  }

  terminalNotices(bot) {
    const text = this.noticeOf(bot);
    this.noticed = text ? bot.name : null;
    if (!text) return [];
    const way = wayToContinue(bot.name);
    const buttons = h_flex()
      .flex_none()
      .gap(12)
      .items_center()
      .when(Boolean(way), (element) => element.child(quietButton("continue-terminal", way?.label ?? "", () => way.press())))
      .child(solidButton("open-waiting-terminal", "Open terminal").on_click(() => showTerminal(bot.address)));
    return [notice(text, buttons)];
  }

  doubts(bot) {
    const text = answerInDoubt(bot);
    if (!text) return [];
    return [doubtCard(text, (cx) => {
      dismissAnswer(bot.name);
      cx.notify();
    })];
  }

  composer(bot) {
    const enabled = this.canWrite(bot) || this.questions.freeOption(bot) >= 0;
    const written = Boolean(this.message.value().trim());
    const ready = enabled && written;
    const stoppable = bot.status === "working" && !written;
    const stop = (cx) => cx.spawn(() => this.interrupt(bot));
    if (stoppable) onScreen.stop = stop;
    const button = stoppable ? roundButton("stop", "Stop", true, stop, "Stop (⌘⇧.)") : roundButton("send", "Send", ready, (cx) => this.send(this.message.value().trim(), cx));
    const quote = readQuote(chatDraft(bot.name));
    return v_flex()
      .gap(8)
      .children(quote ? [quoteInField(quote, (cx) => this.cancelQuote(cx))] : [])
      .child(messageKeys(this.message, messageField(this.message, enabled, button)));
  }

  footer(bot, question, view) {
    if (bot.status === "unknown") return askInChat(bot.name);
    if (bot.status === "offline") return notice(offlineNotice(bot.name), solidButton("start", "Start").on_click((_event, cx) => cx.spawn(() => startBot(bot))));
    return v_flex()
      .gap(8)
      .when(Boolean(this.error), (element) => element.child(div().text_size(12).text_color(theme().blocked).child(`Couldn't read the conversation: ${this.error}`)))
      .when(bot.status === "blocked", (element) => element.child(this.blockedNotice(bot, question, view)))
      .children(this.stopNotices(bot))
      .children(this.terminalNotices(bot))
      .child(this.composer(bot));
  }

  header(bot) {
    const colors = theme();
    return h_flex()
      .h(52)
      .px(18)
      .flex_none()
      .items_center()
      .justify_between()
      .child(h_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .items_center()
        .child(this.profileButton(bot))
        .child(agentButton(bot).flex_shrink(1)))
      .child(h_flex().flex_none().gap(4)
        .child(inboxButton())
        .child(this.headerButton("toggle-memory", this.showMemory ? "Back to the conversation" : "Memory", "file-text", this.showMemory ? colors.foreground : colors.muted, (cx) => {
          this.showMemory = !this.showMemory;
          this.showProfile = false;
          cx.notify();
        }))
        .child(this.headerButton("toggle-computer", "Show or hide the computer", "monitor", bot.status === "working" ? colors.working : colors.muted, () => run("layout.toggle", { id: "panel" }))));
  }

  profileButton(bot) {
    const colors = theme();
    const { role } = drawnProfile(bot.name);
    const click = this.showProfile ? "Back to the conversation" : "Profile";
    return h_flex()
      .id("toggle-profile")
      .min_w(Math.min(widthBesideName + widthOfLetter * shownName(bot.name).length, widestKept))
      .flex_shrink(1000)
      .ml(-6)
      .px(6)
      .py(4)
      .gap(8)
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .role("button")
      .accessibility_label(`Profile of ${shownName(bot.name)}`)
      .tooltip(role ? `${role}\n${click}` : click)
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => this.toggleProfile(cx))
      .child(avatar(bot, 26, undefined, worksIn(bot, "chat")))
      .child(nameWithTag(bot.name, div().min_w(0).truncate().text_size(15).font_semibold().text_color(colors.foreground).child(shownName(bot.name))))
      .when(Boolean(role), (element) => element.child(div().min_w(0).flex_shrink(10000).truncate().text_size(12).text_color(colors.muted).child(role ?? "")));
  }

  headerButton(id, label, icon, color, press) {
    return div()
      .id(id)
      .p(7)
      .rounded(8)
      .cursor_pointer()
      .tooltip(label)
      .hover((style) => style.bg(theme().hover))
      .on_click((_event, cx) => press(cx))
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(17).text_color(color));
  }

  body(bot, cx) {
    if (this.showMemory) return this.memory.render(bot, this.canWrite(bot), this.outgoingOf(bot.name), cx);
    if (this.showProfile) return this.profile.render(bot, this.canWrite(bot), this.items, this.outgoingOf(bot.name));
    if (this.loaded && !this.found.past && !this.items.length && !this.outgoingOf(bot.name).length) return this.empty(bot);
    return this.timeline(bot);
  }

  leaveFormerBot(name) {
    const forgotten = timesForgotten(chatDraft(name));
    if ((this.forgotten[name] ?? 0) === forgotten) return;
    this.forgotten[name] = forgotten;
    this.memory.forget(name);
    if (this.name !== name) return;
    this.name = null;
    this.filled = null;
  }

  render(cx) {
    const name = selectedBot();
    if (name) this.leaveFormerBot(name);
    const root = v_flex().size_full().bg(theme().background);
    if (name && this.filled === name) keepDraft(chatDraft(name), this.message.value() || null);
    if (name && this.name !== name) this.open(name, cx);
    if (!name) return root.child(h_flex().h(52).px(18).flex_none().items_center().justify_end().child(inboxButton()));
    const hasNewFound = this.followFound(name);
    this.deliverWaiting(cx);
    this.memory.followRequests();
    const bot = readBot(name);
    this.images.follow(this.items, ({ id, kind, text }) => (["mine", "reply"].includes(kind) ? { id, text, folder: bot.folder, isTyped: kind === "mine" } : null), cx);
    const question = this.questions.follow(bot, cx, () => this.scrollToEnd(name));
    const hasNewStatus = this.followStatus(bot);
    if (this.isBehind || hasNewFound || hasNewStatus) this.readAgain(name, cx);
    return root
      .child(this.header(bot))
      .child(this.body(bot, cx))
      .child(centered(v_flex().gap(8).children(this.found.notices((cx) => this.showLatest(cx))).children(this.older.notices(() => this.items, (cx) => this.showLatest(cx))).children(this.doubts(bot)).child(this.footer(bot, question, this.requests.look(name, question, cx)))).pt(12).pb(18));
  }
}
