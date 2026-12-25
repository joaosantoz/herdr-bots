import { div } from "gpui-kit";
import { ScrollHandle, TextareaState, h_flex, v_flex } from "gpui-base";
import { notify, settings } from "herdr";
import { withActions } from "./actions.js";
import { avatar } from "./avatar.js";
import { ChatImages } from "./chat-images.js";
import { theme } from "./drawing.js";
import { worksIn } from "./places.js";
import { keepDraft, readDraft, roomDraft, saveDraft } from "./drafts.js";
import { FoundMessage, chooseFound } from "./found.js";
import { nameWithTag } from "./group-view.js";
import { isQuoted, withoutCode } from "./mentions.js";
import { MentionMenu } from "./mention-menu.js";
import { arcGap } from "./motions.js";
import { isPaused } from "./pause.js";
import { bubble, centered, heightOfDay, heightOfTime, markdown, messageField, notice, quietButton, restoreText, roundButton, solidButton, submittedText, timed, timeOf } from "./pieces.js";
import { heightOfQuote, quoteInField, quoteInMessage, replyAction } from "./quote-view.js";
import { ConversationChanged } from "./older-lines.js";
import { OlderMessages, aboveIn, heightOfStart, startOfConversation, withSign } from "./older-messages.js";
import { giveMessageBack, quoteOf, readQuote, saveQuote } from "./quotes.js";
import { RowWindow, heightOfText } from "./row-window.js";
import { turnLines } from "./room-turns.js";
import { changeDelivery, ignoredCall, postMessage, readDeliveries, readMessages, readMessagesBefore, readMessagesNear, recipientsOf, roomChange, roomMembers, roomsVersion, stopRoom } from "./rooms.js";
import { settingsButton } from "./settings.js";
import { messageKeys, onScreen } from "./shortcuts.js";
import { isFree, openTerminalOf, readBot, selectBot, selectedRoom, startBot } from "./team.js";
import { inboxButton } from "./views.js";
import { ignoredStopsIn, stopNotice, waysToStop } from "./stops.js";
import { roomWaitOf, terminalNotice, waitsForUser, wayToContinue } from "./waits.js";
import { namesOf, shownName } from "./names.js";

const rowGap = 18;
const spaceAbove = 12;
const heightOfIgnoredCall = 22;

const heightOfIgnored = ({ ignored = [] }) => heightOfIgnoredCall * ignored.length;

const heightOfMessage = (message, previous) => heightOfText(message.text) + heightOfIgnored(message) + heightOfQuote(message) + heightOfDay(message, previous) + (message.sender ? 0 : heightOfTime);

const heightOfRow = (message, previous) => (message.kind === "start" ? heightOfStart : heightOfMessage(message, previous));

const messagesOf = (roomName) => ({
  first: async () => ({ before: "" }),
  isStart: (cursor) => cursor === null,
  async read({ before }, limit) {
    const found = await readMessagesBefore(roomName(), String(before), limit + 1);
    if (before && !found.length) throw new ConversationChanged("The room changed");
    const messages = found.slice(-limit);
    const [first] = messages;
    return {
      content: messages,
      count: messages.length,
      from: { before: before || (messages.at(-1)?.id ?? 0) + 1 },
      next: found.length <= limit ? null : { before: first.id },
      oldest: first?.time ?? "",
      newest: messages.at(-1)?.time ?? "",
    };
  },
  compose: async (parts) => parts.toReversed().flatMap((part) => part.content),
});

const endings = { failed: "didn't answer", interrupted: "was stopped before it answered" };
const mostLooseNotices = 3;
const tallestList = 200;
const shortestList = 70;
const heightAroundList = 400;
const listHeight = (roomHeight) => Math.min(tallestList, Math.max(shortestList, roomHeight - heightAroundList));

const turnLine = (line, index) => div().id(`turn-${index}`).min_w(0).text_size(12).text_color(theme().muted).child(line);

const ignoredLine = (bot) => div().min_w(0).text_size(12).text_color(theme().muted).child(ignoredCall(bot));

const isWord = (name) => /^[\w-]+$/.test(name);

const wordOf = (name) => new RegExp(`(?<![\\w@./-])(?:${namesOf(name).filter(isWord).join("|")})(?![\\w@-]|[./'’]\\w)`, "i");

function idleLabel(bot) {
  if (bot.status === "unknown") return "Waiting for you to say if it is the same bot";
  return isPaused() ? "Paused" : (isFree(bot) && roomWaitOf(bot.name)) || "Waiting";
}

export class RoomChat {
  init(cx) {
    this.name = null;
    this.change = roomChange().version;
    this.sending = false;
    this.hovered = null;
    this.noticeCount = 0;
    this.isListOpen = false;
    this.tallest = tallestList;
    this.listScroll = ScrollHandle.new();
    this.scroll = ScrollHandle.new();
    this.images = new ChatImages();
    this.rows = new RowWindow(this.scroll, heightOfRow, { gap: rowGap, top: spaceAbove, followsEnd: true });
    this.found = new FoundMessage(this.rows, (target) => readMessagesNear(this.name, target.id));
    this.older = new OlderMessages(this.rows, () => messagesOf(() => this.name));
    this.message = TextareaState.new({ placeholder: "Message, or @name to choose who answers", rows: 1 });
    this.message.set_auto_grow(1, 8);
    this.message.on("submit", (event, cx) => {
      if (event.shift || this.mentions.acceptOnEnter(cx)) return;
      this.send(submittedText(this.message), cx);
    });
    this.message.on("change", (_event, cx) => {
      this.mentions.refresh(cx);
      cx.notify();
    });
    this.mentions = new MentionMenu(this.message, () => roomMembers(this.name));
  }

  follow(name, cx) {
    const version = roomsVersion();
    if (this.name === name && this.version === version) return;
    const opened = this.name !== name;
    if (opened) {
      this.messages = [];
      this.rows.clear();
      this.deliveries = [];
      this.loaded = false;
      this.found.leave();
      this.older.leave();
      this.isListOpen = false;
      this.error = null;
      this.opening = {};
      this.isFilled = false;
    }
    this.name = name;
    this.version = version;
    const draft = readDraft(roomDraft(name)) ?? "";
    const { opening } = this;
    cx.spawn(async (cx) => {
      await null;
      if (opened && this.opening === opening) {
        this.mentions.forget();
        restoreText(this.message, draft);
        this.mentions.restored();
        this.isFilled = true;
        this.message.focus();
      }
      await this.load(name, cx);
    });
  }

  followChange() {
    const { version, from, to } = roomChange();
    if (version === this.change) return;
    this.change = version;
    if (this.name === from) this.name = to;
  }

  stop(cx) {
    const name = this.name;
    cx.spawn(async () => {
      try {
        await stopRoom(name);
      } catch (error) {
        notify({ title: "Couldn't stop the room", body: error.message, level: "error" });
      }
    });
  }

  buttons(stoppable) {
    const text = this.message.value().trim();
    if (stoppable) onScreen.stop = (cx) => this.stop(cx);
    return h_flex()
      .flex_none()
      .gap(6)
      .when(stoppable, (element) => element.child(roundButton("stop", "Stop", true, (cx) => this.stop(cx), "Stop (⌘⇧.)")))
      .when(!stoppable || Boolean(text), (element) => element.child(roundButton("send", "Send", Boolean(text), (cx) => this.send(text, cx))));
  }

  mention(name, cx) {
    const lines = this.message.value().split("\n");
    const common = withoutCode(this.message.value()).split("\n");
    const place = common.findIndex((line) => !isQuoted(line) && wordOf(name).test(line));
    const found = common[place]?.match(wordOf(name));
    if (found) lines[place] = `${lines[place].slice(0, found.index)}@${shownName(name)}${lines[place].slice(found.index + found[0].length)}`;
    restoreText(this.message, lines.join("\n"));
    this.mentions.restored();
    this.message.focus();
    cx.notify();
  }

  recipients(members) {
    const text = this.message.value().trim();
    if (!text || !this.loaded || !members.length) return [];
    const received = recipientsOf(text, members, this.messages, readQuote(roomDraft(this.name)));
    const written = withoutCode(text).split("\n").filter((line) => !isQuoted(line)).join("\n");
    const named = members.filter((name) => !received.includes(name) && isWord(shownName(name)) && wordOf(name).test(written));
    return [h_flex()
      .id("recipients")
      .px(12)
      .gap(8)
      .flex_wrap()
      .items_center()
      .child(div().min_w(0).text_size(12).text_color(theme().muted).child(`To ${received.map(shownName).join(", ")}`))
      .children(named.map((name) => quietButton(`mention-${name}`, `Mention ${shownName(name)}`, (cx) => this.mention(name, cx))))];
  }

  atEnd() {
    return this.rows.isFollowing();
  }

  async load(name, cx) {
    try {
      const [messages, deliveries] = await Promise.all([readMessages(name), readDeliveries(name)]);
      if (this.name !== name) return;
      await this.older.followLive(messages);
      if (this.name !== name) return;
      const follow = !this.holdsPosition() && (!this.loaded || this.sending || this.atEnd());
      this.sending = false;
      this.messages = messages;
      this.deliveries = deliveries;
      this.loaded = true;
      this.error = null;
      if (follow) this.rows.goToEnd();
      await this.found.show(messages, cx);
    } catch (error) {
      this.error = `Couldn't read the room: ${error.message}`;
    }
    cx.notify();
  }

  holdsPosition() {
    return this.found.holdsPosition() || this.older.holdsPosition();
  }

  showLatest(cx) {
    this.found.leave();
    this.older.leave();
    this.rows.goToEnd();
    cx.notify();
  }

  followFound(name, cx) {
    if (!this.found.follow(`#${name}`)) return;
    this.older.leave();
    if (this.loaded) cx.spawn((cx) => this.load(name, cx));
  }

  fitList(height, cx) {
    const tallest = listHeight(height);
    if (tallest === this.tallest) return;
    this.tallest = tallest;
    cx.notify();
  }

  keepEndVisible(count) {
    if (count > this.noticeCount && !this.holdsPosition() && this.atEnd()) this.rows.goToEnd();
    this.noticeCount = count;
  }

  send(text, cx) {
    const members = roomMembers(this.name);
    if (!text || !this.loaded || !members.length) return;
    const name = this.name;
    this.mentions.forget();
    this.message.set_value("");
    const quote = readQuote(roomDraft(name));
    saveDraft(roomDraft(name), null);
    saveQuote(roomDraft(name), null);
    this.sending = true;
    this.found.leave();
    this.older.leave();
    cx.spawn(async (cx) => {
      try {
        await postMessage(name, "", text, 0, recipientsOf(text, members, this.messages, quote), quote);
      } catch (error) {
        giveMessageBack(roomDraft(name), text, quote);
        if (this.name === name) {
          restoreText(this.message, readDraft(roomDraft(name)));
          this.mentions.restored();
        }
        notify({ title: "Couldn't send the message", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  reply(message, cx) {
    saveQuote(roomDraft(this.name), quoteOf(message, message.sender || "User"));
    this.message.focus();
    cx.notify();
  }

  cancelQuote(cx) {
    saveQuote(roomDraft(this.name), null);
    cx.notify();
  }

  openQuote(quote, cx) {
    chooseFound(`#${this.name}`, { ...quote, id: Number(quote.id) });
    cx.notify();
  }

  hover(id, hovered, cx) {
    if (!hovered && this.hovered !== id) return;
    this.hovered = hovered ? id : null;
    cx.notify();
  }

  row(message, previous) {
    const action = replyAction(message, true, (cx) => this.reply(message, cx));
    return timed(message, previous, withActions(this.images.under(message.id, this.content(message), (row) => (message.sender ? row.pl(40) : row.justify_end())), this.hovered === message.id, [action]))
      .id(`row-${message.id}`)
      .on_hover((hovered, cx) => this.hover(message.id, hovered, cx));
  }

  content(message) {
    if (!message.sender) return bubble(message, message.quote && quoteInMessage(message.id, message.quote, (quote, cx) => this.openQuote(quote, cx)));
    return h_flex()
      .id(`message-${message.id}`)
      .min_w(0)
      .gap(12)
      .items_start()
      .child(this.avatarOf(message.sender, 28))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .child(h_flex()
          .gap(8)
          .items_center()
          .child(nameWithTag(message.sender, div().min_w(0).truncate().text_size(12).font_semibold().text_color(theme().muted).child(shownName(message.sender))))
          .child(timeOf(message)))
        .child(markdown(`room-message-${message.id}`, message.text))
        .children((message.ignored ?? []).map(ignoredLine)));
  }

  avatarOf(name, size) {
    const bot = readBot(name);
    return avatar(bot, size, undefined, worksIn(bot, { room: this.name }));
  }

  activity(bot) {
    const label = bot.status === "working" ? bot.action ?? "Working" : idleLabel(bot);
    return centered(h_flex()
      .gap(10)
      .py(arcGap)
      .items_center()
      .child(this.avatarOf(bot.name, 28))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(theme().muted).child(`${shownName(bot.name)} · ${label}`)));
  }

  terminalButtons(bot) {
    const way = wayToContinue(bot.name);
    return h_flex()
      .flex_none()
      .gap(12)
      .items_center()
      .when(Boolean(way), (element) => element.child(quietButton(`continue-${bot.name}`, way?.label ?? "", () => way.press())))
      .child(solidButton(`terminal-${bot.name}`, "Open terminal").on_click(() => openTerminalOf(bot.name)));
  }

  pendingNotices(waiting, unanswered) {
    const blocked = waiting.filter((bot) => bot.status === "blocked").map((bot) => ({ id: waiting.indexOf(bot), name: bot.name, state: "waiting", draw: () => notice(`${shownName(bot.name)} needs you`, solidButton(`open-${bot.name}`, "Open").on_click(() => selectBot(bot.name))) }));
    const withText = waiting.filter((bot) => isFree(bot) && waitsForUser(bot.name)).map((bot) => ({ id: waiting.indexOf(bot), name: bot.name, state: "waiting", draw: () => notice(terminalNotice(bot.name), this.terminalButtons(bot)) }));
    const ended = unanswered.map((delivery) => ({ id: delivery.id, name: delivery.bot, state: delivery.state, draw: () => notice(`${shownName(delivery.bot)} ${endings[delivery.state]}`, solidButton(`retry-${delivery.id}`, "Try again").on_click((_event, cx) => cx.spawn(() => changeDelivery(delivery.id, "waiting")))) }));
    return [...blocked, ...withText, ...ended];
  }

  stopNotices() {
    return ignoredStopsIn(selectedRoom()).map((name) => {
      const [again, open] = waysToStop(name);
      return notice(stopNotice(name), h_flex().flex_none().gap(12).items_center()
        .child(quietButton(`${open.id}-${name}`, open.label, () => open.press()))
        .child(solidButton(`${again.id}-${name}`, again.label).on_click((_event, cx) => cx.spawn(() => again.press()))));
    });
  }

  offlineNotices(waiting) {
    const offline = waiting.filter((bot) => bot.status === "offline");
    if (!offline.length) return [];
    return [notice(`${offline.map((bot) => shownName(bot.name)).join(", ")} ${offline.length === 1 ? "is" : "are"} offline`, solidButton("start-members", "Start").on_click((_event, cx) => cx.spawn(() => Promise.all(offline.map(startBot)))))];
  }

  notices(waiting, unanswered) {
    const pending = this.pendingNotices(waiting, unanswered);
    if (pending.length > mostLooseNotices) return [...this.stopNotices(), ...this.offlineNotices(waiting), ...this.joinedNotices(pending)];
    this.isListOpen = false;
    return [...this.stopNotices(), ...this.offlineNotices(waiting), ...pending.map(({ draw }) => draw())];
  }

  joinedNotices(pending) {
    const colors = theme();
    const groups = [["failed", "failed"], ["interrupted", "stopped"], ["waiting", "waiting"]].map(([state, word]) => ({ word, found: pending.filter((entry) => entry.state === state).toSorted((first, second) => first.id - second.id) }));
    const ordered = groups.flatMap(({ found }) => found);
    const counts = groups.filter(({ found }) => found.length).map(({ word, found }) => `${found.length} ${word}`).join(", ");
    const names = [...new Set(ordered.map(({ name }) => shownName(name)))].join(", ");
    const summary = v_flex()
      .child(`${pending.length} answers need attention: ${counts}`)
      .child(div().truncate().text_size(12).text_color(colors.muted).child(names));
    const toggle = solidButton("toggle-pending", this.isListOpen ? "Hide" : "Show").on_click((_event, cx) => {
      this.isListOpen = !this.isListOpen;
      this.listScroll = ScrollHandle.new();
      cx.notify();
    });
    if (!this.isListOpen) return [notice(summary, toggle)];
    const list = v_flex()
      .id("pending-answers")
      .max_h(this.tallest)
      .overflow_y_scroll()
      .track_scroll(this.listScroll)
      .gap(8)
      .children(ordered.map(({ draw }) => draw().flex_none()));
    return [list, notice(summary, toggle)];
  }

  empty(members) {
    const colors = theme();
    return v_flex()
      .flex_1()
      .items_center()
      .justify_center()
      .gap(14)
      .child(h_flex().gap(8).flex_wrap().justify_center().children(members.map((member) => this.avatarOf(member, 48))))
      .child(div().text_size(13).text_color(colors.muted).child("@name calls one bot, @everyone calls them all"));
  }

  recover() {
    if (!this.isFilled) this.name = null;
    this.version = null;
  }

  ending(active) {
    return v_flex().min_h(1).flex_none().gap(8).children((this.found.past || this.older.holdsPosition() ? [] : active).map((bot) => this.activity(bot)));
  }

  followWheel({ delta }, cx) {
    this.rows.followScroll(cx);
    if (!this.found.holdsPosition()) this.older.follow(delta.y > 0, () => this.messages, cx);
  }

  timeline(active) {
    const messages = this.found.past ?? this.older.withStart(this.older.past ?? this.messages);
    this.rows.choose(messages);
    return withSign(v_flex()
      .id(`room-${this.name}`)
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .track_scroll(this.scroll)
      .on_scroll_wheel((event, cx) => this.followWheel(event, cx))
      .children(this.rows.draw((message, index) => this.found.mark(message, message.kind === "start" ? startOfConversation() : this.row(message, aboveIn(messages, index)), -8), this.ending(active))), this.older);
  }

  render(cx) {
    const colors = theme();
    const name = selectedRoom();
    this.followChange();
    if (this.name && this.name === name && this.isFilled) keepDraft(roomDraft(name), this.message.value() || null);
    this.follow(name, cx);
    this.followFound(name, cx);
    this.images.follow(this.messages, ({ id, kind, sender, text }) => (kind === "start" ? null : { id, text, folder: sender && readBot(sender).folder, isTyped: !sender }), cx);
    const members = roomMembers(name);
    const open = this.deliveries.filter((delivery) => !endings[delivery.state]);
    const waiting = [...new Set(open.map((delivery) => delivery.bot))].map(readBot);
    const active = waiting.filter((bot) => !["offline", "blocked"].includes(bot.status));
    const unanswered = this.deliveries.filter((delivery) => endings[delivery.state]);
    const notices = [...this.notices(waiting, unanswered), ...turnLines(this.deliveries).map((line, index) => turnLine(line, index))];
    this.keepEndVisible(notices.length + (this.isListOpen ? this.deliveries.length : 0));
    const quote = readQuote(roomDraft(name));
    return v_flex()
      .size_full()
      .bg(colors.background)
      .on_size_change((size, cx) => this.fitList(size.height / (settings().zoom || 1), cx))
      .child(h_flex()
        .h(52)
        .px(18)
        .gap(10)
        .flex_none()
        .items_center()
        .child(div().min_w(0).truncate().text_size(15).font_semibold().text_color(colors.foreground).child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(colors.muted).child(members.map(shownName).join(", ")))
        .child(h_flex().flex_none().gap(4).child(inboxButton()).child(settingsButton(name))))
      .child(this.loaded && !this.messages.length ? this.empty(members) : this.timeline(active))
      .child(centered(v_flex()
        .gap(8)
        .when(Boolean(this.error), (element) => element.child(div().text_size(12).text_color(colors.blocked).child(this.error ?? "")))
        .children(this.found.notices((cx) => this.showLatest(cx)))
        .children(this.older.notices(() => this.messages, (cx) => this.showLatest(cx)))
        .children(notices)
        .children(quote ? [quoteInField(quote, (cx) => this.cancelQuote(cx))] : [])
        .children(this.recipients(members))
        .child(this.mentions.render(messageKeys(this.message, messageField(this.message, true, this.buttons(open.length > 0)))))).pt(12).pb(18));
  }
}
