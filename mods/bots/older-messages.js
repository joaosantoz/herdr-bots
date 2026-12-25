import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { theme } from "./drawing.js";
import { ConversationChanged } from "./older-lines.js";
import { notice, solidButton } from "./pieces.js";

const linesInPart = 200;
export const mostLines = 800;
const mostToOpen = 2000;
const timeToDraw = 60;
const longestWait = 50;

const oldestOf = (parts) => parts.findLast((part) => part.count).oldest;
const lastId = (rows) => rows.at(-1)?.events?.at(-1).id ?? rows.at(-1)?.id;
const total = (parts) => parts.reduce((sum, part) => sum + part.count, 0);
const lastTime = (row) => row?.events?.at(-1).time ?? row?.time ?? "";

export class OlderMessages {
  constructor(rows, readerOf, readLive = async () => {}) {
    this.rows = rows;
    this.readerOf = readerOf;
    this.readLive = readLive;
    this.stopFollowing = () => {};
    this.leave();
  }

  leave() {
    this.past = null;
    this.parts = [];
    this.left = 0;
    this.cursor = null;
    this.startId = null;
    this.wholeId = null;
    this.endLive();
    this.error = null;
    this.failedUp = true;
    this.turn = null;
    this.isLoading = false;
    this.lastSeen = null;
  }

  get shown() {
    return this.parts.slice(this.left);
  }

  isAtStart(items) {
    return this.startId !== null && items[0]?.id === this.startId;
  }

  withStart(items) {
    return this.isAtStart(items) ? [{ kind: "start", id: "start", time: items[0].time }, ...items] : items;
  }

  holdsPosition() {
    return this.past !== null && !this.isLive;
  }

  follow(goesUp, live, cx) {
    if (goesUp && !this.rows.isAtEnd()) this.endLive();
    if (this.isLive) return;
    if (this.turn || (this.error && goesUp === this.failedUp)) return;
    if (goesUp ? !this.needsOlder(live) : !this.past) return;
    this.start(goesUp, live, cx);
  }

  tryAgain(live, cx) {
    if (this.turn) return;
    this.error = null;
    this.start(this.failedUp, live, cx);
  }

  start(goesUp, live, cx) {
    const turn = {};
    this.turn = turn;
    cx.spawn(async (cx) => {
      try {
        await (goesUp ? this.goUp(turn, live, cx) : this.goDown(turn, live, cx));
      } catch (error) {
        if (this.turn === turn) this.fail(error, goesUp);
      }
      cx.notify();
      if (this.turn !== turn) return;
      this.turn = null;
      this.isLoading = false;
    });
  }

  fail(error, goesUp) {
    this.failedUp = goesUp;
    if (!(error instanceof ConversationChanged)) {
      this.error = error;
      return;
    }
    this.leave();
    this.rows.goToEnd();
    notify({ title: "Back to the latest messages", body: "The file of the conversation changed while you read it", level: "info" });
  }

  needsOlder(live) {
    return live().length > 0 && !this.isWhole(live()) && !this.isAtStart(this.past ?? live()) && this.rows.isNearStart();
  }

  isWhole(items) {
    return this.past === null && this.wholeId === items[0].id && this.rows.fitsAll();
  }

  async settle(cx) {
    for (let wait = 0; wait < longestWait; wait += 1) {
      await cx.sleep(timeToDraw);
      if (this.rows.aim === null) return;
    }
  }

  async goUp(turn, live, cx) {
    while (this.turn === turn && this.needsOlder(live)) {
      this.isLoading = true;
      cx.notify();
      await (this.past ? this.loadOlder(turn) : this.open(turn, live()));
      if (this.turn !== turn) return;
      this.isLoading = false;
      cx.notify();
      await this.settle(cx);
    }
  }

  async readSince(reader, time, size = linesInPart) {
    let cursor = await reader.first();
    let parts = [];
    while (!reader.isStart(cursor) && (total(parts) < linesInPart || (oldestOf(parts) >= time && total(parts) < mostToOpen))) {
      const part = await reader.read(cursor, size);
      parts = [...parts, part];
      cursor = part.next;
    }
    return { parts, cursor };
  }

  async open(turn, live) {
    const reader = this.readerOf();
    let { parts, cursor } = await this.readSince(reader, live[0].time);
    if (!reader.isStart(cursor)) {
      const part = await reader.read(cursor, linesInPart);
      parts = [...parts, part];
      cursor = part.next;
    }
    if (this.turn !== turn) return;
    const items = parts.length ? await reader.compose(parts) : [];
    if (this.turn !== turn) return;
    if (reader.isStart(cursor) && (!items.length || items[0].id === live[0].id)) {
      const isWhole = this.rows.fitsAll();
      this.wholeId = isWhole ? live[0].id : null;
      this.startId = isWhole ? null : live[0].id;
      this.rows.keepPlace();
      return;
    }
    this.reader = reader;
    this.lastSeen = lastId(live);
    this.keep(parts, 0, cursor, items);
  }

  keep(parts, left, cursor, items) {
    this.parts = parts;
    this.left = left;
    this.cursor = cursor;
    this.past = items;
    this.startId = this.reader.isStart(cursor) ? items[0]?.id ?? null : null;
    this.keepPlaceIn(items);
  }

  async loadOlder(turn) {
    const part = await this.reader.read(this.cursor, linesInPart);
    if (this.turn !== turn) return;
    const parts = [...this.parts, part];
    const left = this.leftAfter(parts);
    const items = await this.reader.compose(parts.slice(left), parts.slice(0, left));
    if (this.turn !== turn) return;
    this.keep(parts.map((kept, index) => (index < left ? { ...kept, content: null } : kept)), left, part.next, items);
  }

  leftAfter(parts) {
    const end = lastTime(this.rows.rowsNear().at(-1));
    const isBelow = (part) => !part.count || part.oldest > end;
    let { left } = this;
    while (total(parts.slice(left)) > mostLines && left < parts.length - 2 && end && isBelow(parts[left])) left += 1;
    return left;
  }

  async goDown(turn, live, cx) {
    while (this.turn === turn && this.left > 0 && this.rows.isNearEnd()) {
      await this.loadNewer(turn);
      if (this.turn !== turn) return;
      cx.notify();
      await this.settle(cx);
    }
    if (this.turn !== turn || this.left > 0 || !this.rows.isAtEnd()) return;
    if (!this.canJoin(live())) await this.readLive(cx);
    if (this.turn !== turn || !this.rows.isAtEnd()) return;
    if (this.canJoin(live())) {
      this.join(live());
      return;
    }
    if (!(await this.catchUp(live(), () => this.turn === turn))) return;
    cx.notify();
    await this.settle(cx);
    if (this.turn !== turn || this.past === null || !this.rows.isAtEnd()) return;
    this.beginLive();
    if (!this.hasNews(live())) return;
    await this.followLive(live());
    if (this.turn === turn && !this.holdsPosition()) this.rows.goToEnd();
  }

  async catchUp(live, isCurrent) {
    const time = this.rows.rowsNear()[0]?.time ?? "";
    const { reader } = this;
    const { parts, cursor } = await this.readSince(reader, time, mostLines);
    if (!parts.length) throw new ConversationChanged("The conversation is gone");
    const items = await reader.compose(parts, [], true);
    if (!isCurrent()) return false;
    if (!items.length || items[0].time > time) {
      this.join(live);
      return true;
    }
    this.lastSeen = lastId(live);
    this.keep(parts, 0, cursor, items);
    return true;
  }

  beginLive() {
    this.isLive = true;
    this.following = Promise.resolve();
    this.stopped = new Promise((resolve) => {
      this.stopFollowing = resolve;
    });
  }

  endLive() {
    this.isLive = false;
    this.stopFollowing();
  }

  async followLive(live) {
    if (this.past && !live.length) this.fail(new ConversationChanged("The conversation is gone"), false);
    if (!this.isLive) return;
    const { stopped } = this;
    this.newestLive = live;
    this.following = this.following.then(() => (this.stopped === stopped ? this.followOnce(live) : undefined));
    await Promise.race([this.following, stopped]);
  }

  async followOnce(live) {
    if (!this.isLive || live !== this.newestLive) return;
    if (this.canJoin(live)) {
      this.join(live);
      return;
    }
    const { past } = this;
    const isCurrent = () => this.isLive && this.past === past;
    try {
      await this.catchUp(live, isCurrent);
    } catch {
      if (isCurrent()) this.join(live);
    }
  }

  async loadNewer(turn) {
    const { from, count } = this.parts[this.left - 1];
    const part = await this.reader.read(from, count);
    if (this.turn !== turn) return;
    const left = this.left - 1;
    const parts = this.withoutOldest(this.parts.map((kept, index) => (index === left ? part : kept)), left);
    const cursor = parts.at(-1).next;
    const items = await this.reader.compose(parts.slice(left), parts.slice(0, left));
    if (this.turn !== turn) return;
    this.keep(parts, left, cursor, items);
  }

  withoutOldest(parts, left) {
    const start = this.rows.rowsNear()[0]?.time ?? "";
    let kept = parts;
    while (total(kept.slice(left)) > mostLines && kept.length > left + 2 && kept.at(-1).newest < start) kept = kept.slice(0, -1);
    return kept;
  }

  canJoin(live) {
    const ids = new Set(["start", ...live.map((item) => item.id)]);
    return this.rows.rowsNear().every((row) => ids.has(row.id));
  }

  join(live) {
    this.leave();
    this.keepPlaceIn(live);
  }

  keepPlaceIn(items) {
    const ids = new Set(items.map((item) => item.id));
    const lost = this.rows.rowsNear().filter((row) => row.kind !== "start" && !ids.has(row.id));
    this.rows.keepPlace(new Map(lost.map((row) => [row.id, (items.findLast((item) => item.time <= row.time) ?? items[0])?.id])));
  }

  hasNews(live) {
    return this.past !== null && lastId(live) !== this.lastSeen;
  }

  sign() {
    if (!this.isLoading) return [];
    const colors = theme();
    return [h_flex()
      .id("loading-older")
      .absolute()
      .top(8)
      .left(0)
      .right(0)
      .justify_center()
      .child(div().px(12).py(4).rounded(12).bg(colors.raised).text_size(12).text_color(colors.muted).child("Loading older messages"))];
  }

  notices(live, showLatest) {
    const failed = this.error ? [notice(`Couldn't load the older messages: ${this.error.message}`, solidButton("retry-older", "Try again").on_click((_event, cx) => this.tryAgain(live, cx)))] : [];
    if (!this.holdsPosition()) return failed;
    const label = this.hasNews(live()) ? "See the new messages" : "Back to the latest";
    return [...failed, notice("You are reading older messages", solidButton("show-latest", label).on_click((_event, cx) => showLatest(cx)))];
  }
}

export const heightOfStart = 30;

export const aboveIn = (items, index) => (items[index - 1]?.kind === "start" ? undefined : items[index - 1]);

export const withSign = (timeline, older) => v_flex().relative().flex_1().min_h(0).child(timeline).children(older.sign());

export const startOfConversation = () => h_flex().w_full().h(heightOfStart).justify_center().text_size(12).text_color(theme().dim).child("This is the start of the conversation");
