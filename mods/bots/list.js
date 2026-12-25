import { div, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { readdir } from "fs/promises";
import { checking, exec, layouts, notify, openOverlay, props, run, setShared, settings, shared, spaces, watchFolder, window } from "herdr";
import { theme } from "./drawing.js";
import { plainPreview } from "./plain-text.js";
import { AgentChanges } from "./agent-changes.js";
import { Alerts } from "./alerts.js";
import { avatar, motionOf, stillAvatar } from "./avatar.js";
import { worksIn } from "./places.js";
import { numberOldCards } from "./card-keys.js";
import { loadChoices } from "./choices.js";
import { queryTogether } from "./database.js";
import { compareConversations, conversationKey, isUnread, needsUser, titleOf, togglePinned, updatedRead, lastOfBot } from "./conversations.js";
import { RoomCourier } from "./courier.js";
import { addRecruiter } from "./create.js";
import { DockCount } from "./dock-count.js";
import { writeDrafts } from "./drafts.js";
import { groupTitle, nameWithTag } from "./group-view.js";
import { Groups, groupOf } from "./groups.js";
import { DailyCopy } from "./daily-copy.js";
import { KeepAwake } from "./keep-awake.js";
import { checkFolders, hasCutCreation } from "./known-folders.js";
import { LatestMessages } from "./latest-messages.js";
import { BotWrites } from "./bot-writes.js";
import { arcFor } from "./motions.js";
import { loadExtraFolders } from "./extra-folders.js";
import { forgetMissingQueues } from "./outgoing.js";
import { OutsideChanges } from "./outside-changes.js";
import { pauseButton, pausedNotice } from "./pause-view.js";
import { loadPause } from "./pause.js";
import { loadMove } from "./team-move.js";
import { movedNotice } from "./team-move-view.js";
import { forgetMissingBots, loadPermissions } from "./permissions.js";
import { PhonePage } from "./phone-page.js";
import { isPinned, pinButton, togglePin } from "./pins.js";
import { drawnProfile, loadProfiles, readProfile } from "./profiles.js";
import { askInList } from "./returning-view.js";
import { readRooms, roomsVersion } from "./rooms.js";
import { SearchResults } from "./search-results.js";
import { followSubagents } from "./subagents.js";
import { Requests } from "./shortcuts.js";
import { botsNow, botsRoot, drawnBot, followStarts, loadAgents, readBot, selectBot, selectRoom, selectedBot, selectedRoom, shortTime, statusLabels, writesSilently } from "./team.js";
import { showTabBefore } from "./terminal-guard.js";
import { nextChange } from "./transcript.js";
import { UsageReader } from "./usage.js";
import { isChatOnScreen, shareInboxCount, viewButtons } from "./views.js";
import { Waiting } from "./waiting.js";
import { shownName } from "./names.js";

const loadedAt = new Date().toISOString();
const widthForLayoutName = 250;

const stopWindowDrag = (_event, cx) => cx.stop_propagation();


function noticeOf({ room, status, action, called }) {
  if (room) return called ? { label: statusLabels.blocked } : null;
  if (status === "offline") return { ...(called && { label: statusLabels.blocked }), text: statusLabels.offline };
  if (status === "blocked") return { label: statusLabels.blocked, text: (action ?? "").replace(/\s+/g, " ") };
  if (needsUser({ status })) return { text: statusLabels[status], alert: true };
  if (called) return { label: statusLabels.blocked };
  return null;
}

const closedGroups = () => shared("bots.closedGroups") ?? [];

const mainLayout = () => (layouts().includes("main-uso") ? "main-uso" : "main");

function roomAvatar({ name, bots }) {
  const isWorkingHere = (bot) => worksIn(bot, { room: name });
  const [first, second] = bots.toSorted((left, right) => Number(isWorkingHere(right)) - Number(isWorkingHere(left)));
  const arc = arcFor([first, second].map((bot) => motionOf(bot, isWorkingHere(bot))), 40);
  return div()
    .relative()
    .size(40)
    .flex_none()
    .child(div().absolute().left(0).top(0).child(stillAvatar(first, 26)))
    .child(div().absolute().left(14).top(14).child(stillAvatar(second, 26)))
    .when(Boolean(arc), (element) => element.child(arc));
}

function footerButton(id) {
  const colors = theme();
  return h_flex()
    .id(id)
    .h(36)
    .px(12)
    .gap(10)
    .flex_none()
    .items_center()
    .rounded(9)
    .text_size(13)
    .text_color(colors.muted)
    .cursor_pointer()
    .hover((style) => style.bg(colors.hover).text_color(colors.foreground))
    .on_mouse_down("left", stopWindowDrag);
}

export function openCreate(names) {
  openOverlay({ mod: "bots", kind: "dialog", width: 400, height: 390, props: { part: "create", names, botsRoot: props()?.botsRoot } });
}
const firstRetry = 2000;
const longestRetry = 30000;
const timeToStart = 1000;

export class BotsList {
  failures = new Map();
  written = {};
  warned = new Map();
  watchWait = firstRetry;

  constructor() {
    this.groups = new Groups();
    this.pointed = false;
    this.ready = false;
  }

  init(cx) {
    if (!checking()) setShared("bots.loadedAt", loadedAt);
    this.names = [];
    this.listed = false;
    this.last = {};
    this.latest = new LatestMessages();
    this.writes = new BotWrites();
    this.rooms = [];
    this.version = roomsVersion();
    this.waiting = new Waiting();
    this.alerts = new Alerts(this.waiting);
    this.dock = new DockCount();
    this.width = widthForLayoutName;
    this.courier = new RoomCourier();
    this.courier.init(cx);
    this.changes = new AgentChanges();
    this.changes.init();
    this.outside = new OutsideChanges();
    this.outside.init(cx);
    this.phone = new PhonePage();
    this.phone.init(cx, () => {
      if (!this.listed) return false;
      const botOf = botsNow();
      return { bots: this.names.map((name) => this.bot(name, botOf)), roomRow: (room) => this.room(room), waiting: this.waiting.items(botOf) };
    });
    this.copies = new DailyCopy();
    this.copies.init(cx);
    this.awake = new KeepAwake();
    this.awake.init(cx, () => ({ bots: this.names, waiting: this.courier.waitingBots }));
    this.usage = new UsageReader();
    this.usage.init(cx);
    this.error = null;
    this.hovered = null;
    this.search = InputState.new({ placeholder: "Search" });
    this.requests = new Requests();
    this.results = new SearchResults();
    this.search.on("change", (_event, cx) => {
      this.results.follow(this.search.value(), this.names, cx);
      cx.notify();
    });
    cx.spawn((cx) => this.followFolders(cx));
    cx.spawn((cx) => this.followMessages(cx));
    this.silentWrites = false;
    this.mustRecognize = false;
    cx.timer.every(500, writeDrafts);
    cx.timer.every(1500, (cx) => {
      const botOf = botsNow();
      followStarts(this.names, botOf);
      this.followCutCreations(cx);
      this.changes.follow(cx);
      this.alerts.follow(cx, botOf);
      const waiting = this.waiting.items(botOf).length;
      shareInboxCount(waiting);
      this.dock.follow(waiting);
      const pending = this.silentWrites;
      this.silentWrites = this.names.some((name) => writesSilently(botOf(name)));
      if (pending || this.silentWrites) cx.spawn((cx) => this.loadMessages(cx));
    });
  }

  close() {
    this.dock.close();
  }

  async followFolders(cx) {
    if (!checking()) await this.prepare();
    for (;;) {
      await this.persist(cx, "folders", () => this.loadFolder(cx));
      await this.folderChange(cx);
    }
  }

  async loadFolder(cx) {
    await this.load(cx);
    if (this.error) throw new Error(this.error);
  }

  async folderChange(cx) {
    try {
      await this.follow(cx, "watch", watchFolder(botsRoot()), () => (this.watchWait = firstRetry));
    } catch (error) {
      this.fail("watch", error.message, cx);
      await cx.sleep(this.watchWait);
      this.watchWait = Math.min(this.watchWait * 2, longestRetry);
    }
  }

  async prepare() {
    await exec("mkdir", ["-p", botsRoot()]);
    try {
      await addRecruiter();
    } catch (error) {
      notify({ title: "Couldn't create Bot Resources", body: error.message, level: "error" });
    }
    try {
      await loadPause();
    } catch (error) {
      notify({ title: "Couldn't read if everything is paused", body: error.message, level: "error" });
    }
    try {
      await loadMove();
    } catch (error) {
      notify({ title: "Couldn't read if the team moved", body: error.message, level: "error" });
    }
    try {
      await numberOldCards();
    } catch (error) {
      notify({ title: "Couldn't number the cards", body: error.message, level: "error" });
    }
  }

  async followMessages(cx) {
    let wait = firstRetry;
    for (;;) {
      try {
        this.watched ??= nextChange([botsRoot()]).finally(() => (this.watched = null));
        await this.follow(cx, "changes", this.watched, () => (wait = firstRetry), followSubagents());
      } catch (error) {
        this.fail("changes", error.message, cx);
        await cx.sleep(wait);
        wait = Math.min(wait * 2, longestRetry);
      }
      await this.persist(cx, "messages", () => this.loadMessages(cx));
    }
  }

  async persist(cx, loop, reading) {
    for (let wait = firstRetry; ; wait = Math.min(wait * 2, longestRetry)) {
      try {
        await reading();
        if (this.failures.delete(loop)) cx.notify();
        return;
      } catch (error) {
        this.fail(loop, error.message, cx);
        await cx.sleep(wait);
      }
    }
  }

  async follow(cx, loop, watch, started, reading) {
    const ended = Promise.all([watch, reading]);
    const isUp = Promise.all([reading, this.failures.has(loop) && cx.sleep(timeToStart)]);
    await Promise.race([ended, isUp]);
    started();
    if (this.failures.delete(loop)) cx.notify();
    await ended;
  }

  fail(loop, reason, cx) {
    this.failures.delete(loop);
    this.failures.set(loop, reason);
    cx.notify();
  }

  async warnOnce(title, work) {
    try {
      await work();
      this.warned.delete(title);
    } catch (error) {
      if (this.warned.get(title) !== error.message) notify({ title, body: error.message, level: "error" });
      this.warned.set(title, error.message);
    }
  }

  problem() {
    if (this.error) return `Couldn't open ${botsRoot()}`;
    const reason = [...this.failures.values()].at(-1);
    return reason ? `Couldn't read the bots: ${reason.split("\n")[0].slice(0, 200)}` : null;
  }

  async load(cx) {
    try {
      const entries = await readdir(botsRoot(), { withFileTypes: true });
      this.names = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name);
      this.error = null;
      this.listed = true;
    } catch (error) {
      this.listed = false;
      this.error = String(error);
    }
    if (!this.listed) setShared("bots.unlisted", true);
    if (!this.error) await this.recognize();
    if (!this.error) await this.forgetMissing();
    await this.loadMessages(cx);
  }

  async recognize() {
    if (checking()) return;
    await this.warnOnce("Couldn't check the folders of the bots", () => checkFolders(this.names));
  }

  followCutCreations(cx) {
    this.mustRecognize ||= hasCutCreation();
    if (!this.mustRecognize) return;
    this.mustRecognize = false;
    cx.spawn((cx) => this.recognizeAgain(cx));
  }

  async recognizeAgain(cx) {
    try {
      await checkFolders(this.names);
      cx.notify();
    } catch {
      this.mustRecognize = true;
    }
  }

  async forgetMissing() {
    if (!checking()) forgetMissingQueues(this.names);
    await this.warnOnce("Couldn't take the permissions of deleted bots away", () => forgetMissingBots(this.names));
  }

  async loadTeam(read) {
    const { names } = this;
    await loadAgents(names, read);
    if (this.names !== names) return this.loadTeam(read);
    if (this.listed && shared("bots.unlisted")) setShared("bots.unlisted", false);
  }

  async loadMessages(cx) {
    const version = roomsVersion();
    const together = queryTogether();
    await Promise.all([this.loadTeam(together), loadProfiles(together), loadPermissions(together), loadExtraFolders(together), loadChoices(together), this.readRooms(together)]);
    [this.last, this.written] = await Promise.all([this.latest.read(this.names.map(botsNow())), this.writes.read(this.names)]);
    if (this.listed) this.usage.follow(this.names);
    if (version !== roomsVersion()) await this.readRooms();
    this.results.refresh(cx);
    this.settleGroups();
    const botOf = botsNow();
    const [first] = this.names.map((name) => this.bot(name, botOf)).sort(compareConversations);
    const known = selectedRoom() ? this.rooms.some((room) => room.name === selectedRoom()) : this.names.includes(selectedBot());
    if (!known && this.listed) setShared("bots.selected", first?.name ?? null);
    cx.notify();
  }

  settleGroups() {
    if (!this.listed) return;
    if (!this.ready) this.groups = new Groups();
    this.ready = true;
    const known = new Set(this.names.map((name) => groupOf(readProfile(name).category)));
    const kept = closedGroups().filter((id) => !id.startsWith(groupOf("")) || known.has(id));
    if (kept.length < closedGroups().length) setShared("bots.closedGroups", kept);
  }

  async readRooms(read) {
    this.rooms = await readRooms(read);
  }

  async loadRooms(cx) {
    await this.readRooms();
    this.results.refresh(cx);
    cx.notify();
  }

  followRooms(cx) {
    if (this.version === roomsVersion()) return;
    this.version = roomsVersion();
    cx.spawn((cx) => this.loadRooms(cx));
  }

  room({ name, members, last }, botOf = readBot) {
    const bots = members.map((member) => botOf(member));
    const blocked = bots.some((bot) => bot.status === "blocked");
    const preview = last.text && { time: last.time, text: last.sender ? `${shownName(last.sender)}: ${last.text}` : last.text };
    return {
      name,
      bots,
      room: true,
      pinned: isPinned(conversationKey({ name, room: true })),
      status: blocked ? "blocked" : "idle",
      called: this.waiting.isCalled("room", name),
      action: members.map(shownName).join(", "),
      last: { ...(preview || { time: last.time, text: members.map(shownName).join(", ") }), received: Boolean(last.sender) },
    };
  }

  bot(name, botOf = readBot, profileOf = readProfile) {
    const last = lastOfBot(this.last[name], this.written[name]);
    return { ...botOf(name), called: this.waiting.isCalled("chat", name), category: profileOf(name).category, pinned: isPinned(conversationKey({ name })), last };
  }

  readTimes(conversations) {
    const read = shared("bots.read") ?? {};
    const loaded = conversations.filter((conversation) => conversation.room || conversation.name in this.last);
    const updated = updatedRead(read, loaded, isChatOnScreen() ? shared("bots.selected") : null);
    if (updated !== read) setShared("bots.read", updated);
    return updated;
  }

  hover(key, hovered, cx) {
    if (!hovered && this.hovered !== key) return;
    this.hovered = hovered ? key : null;
    cx.notify();
  }

  togglePin(key, cx) {
    this.hovered = null;
    togglePin(key);
    cx.notify();
  }

  point(pointed, cx) {
    this.pointed = pointed;
    cx.notify();
  }

  toggleGroup(id, cx) {
    setShared("bots.closedGroups", togglePinned(closedGroups(), id));
    cx.notify();
  }

  group({ id, title, keys }, conversations, read) {
    const rows = keys.map((key) => conversations.get(key)).filter(Boolean);
    const places = keys.map((key) => (conversations.has(key) ? this.row(conversations.get(key), read) : div().h(60).flex_none()));
    const closed = closedGroups().includes(id);
    if (!title || !closed) this.shown.push(...rows.map(conversationKey));
    if (!title) return places;
    const state = {
      id,
      title,
      closed,
      count: rows.length,
      open: keys.includes(shared("bots.selected")),
      unread: rows.some((row) => isUnread(row, read)),
      blocked: rows.some(needsUser),
    };
    return [groupTitle(state, (cx) => this.toggleGroup(id, cx)).on_mouse_down("left", stopWindowDrag), ...(closed ? [] : places)];
  }

  rows(conversations, query, read) {
    this.shown = [];
    if (query) {
      const found = conversations.filter(({ name, room }) => [name, room ? name : shownName(name)].some((written) => written.toLowerCase().includes(query))).toSorted(compareConversations);
      this.shown = found.map(conversationKey);
      return found.map((conversation) => this.row(conversation, read));
    }
    const known = new Map(conversations.map((conversation) => [conversationKey(conversation), conversation]));
    const pointed = this.pointed && Boolean(window()?.visible);
    return this.groups.follow(conversations, pointed).flatMap((group) => this.group(group, known, read));
  }

  pinButton(conversation) {
    const colors = theme();
    const key = conversationKey(conversation);
    return pinButton(`pin-${key}`, conversation, { size: 12, color: colors.dim })
      .size(18)
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .hover((style) => style.bg(colors.raised))
      .on_mouse_down("left", stopWindowDrag)
      .on_click((_event, cx) => {
        cx.stop_propagation();
        this.togglePin(key, cx);
      });
  }

  row(bot, read) {
    const colors = theme();
    const key = conversationKey(bot);
    const unread = isUnread(bot, read);
    const showPin = bot.pinned || this.hovered === key;
    const notice = noticeOf(bot);
    const selected = bot.name === (bot.room ? selectedRoom() : selectedBot());
    const title = div().min_w(0).truncate().text_size(14).font_medium().when(unread, (element) => element.font_bold()).text_color(colors.foreground).child(titleOf(bot));
    return h_flex()
      .id(`${bot.room ? "room" : "bot"}-${bot.name}`)
      .h(60)
      .px(10)
      .gap(12)
      .flex_none()
      .items_center()
      .rounded(10)
      .when(selected, (element) => element.bg(colors.selected))
      .hover((style) => style.bg(colors.hover))
      .tooltip(bot.action ?? statusLabels[bot.status])
      .on_mouse_down("left", stopWindowDrag)
      .on_hover((hovered, cx) => this.hover(key, hovered, cx))
      .on_click(() => (bot.room ? selectRoom(bot.name) : selectBot(bot.name)))
      .child(bot.room ? roomAvatar(bot) : avatar(bot, 40, undefined, worksIn(bot, "chat")))
      .child(v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(h_flex()
          .gap(8)
          .items_center()
          .child(div().flex_1().min_w(0).child(bot.category ? nameWithTag(bot.name, title) : title))
          .when(!bot.last && showPin, (element) => element.child(this.pinButton(bot)))
          .when(Boolean(bot.last), (element) => element.child(div().flex_none().text_size(11).text_color(colors.dim).child(shortTime(bot.last.time)))))
        .when(Boolean(bot.last || notice), (element) => element.child(h_flex()
          .h(20)
          .gap(6)
          .items_center()
          .when(Boolean(notice?.label), (line) => line.child(div().id(`needs-you-${bot.name}`).flex_none().text_size(12).text_color(colors.blocked).child(notice?.label ?? "")))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(notice?.alert ? colors.blocked : colors.muted).child(notice?.text ?? plainPreview(bot.last?.text ?? "")))
          .when(unread, (line) => line.child(div().id(`unread-${key}`).role("image").accessibility_label("Unread").size(8).flex_none().rounded(4).bg(colors.accent)))
          .when(Boolean(bot.last) && showPin, (line) => line.child(this.pinButton(bot))))));
  }

  followShortcuts(cx) {
    const asked = this.requests?.take(["previous", "next", "search"]);
    if (!asked) return;
    cx.spawn(async () => {
      await null;
      if (asked === "search") return this.search.focus();
      this.step(asked === "next" ? 1 : -1);
    });
  }

  step(by) {
    const count = this.shown.length;
    if (!count) return;
    const open = this.shown.indexOf(shared("bots.selected"));
    const key = this.shown[open < 0 ? (by > 0 ? 0 : count - 1) : (open + by + count) % count];
    return key.startsWith("#") ? selectRoom(key.slice(1)) : selectBot(key);
  }

  emptyMessage(found) {
    if (!this.names.length) return this.problem() ? null : "No bots yet";
    if (this.results.isActive()) return this.results.message(found.length);
    if (!found.length) return "Nothing with that name";
    return null;
  }

  render(cx) {
    const colors = theme();
    const query = this.search.value().trim().toLowerCase();
    this.followRooms(cx);
    this.changes.follow(cx);
    this.waiting.follow(cx);
    const bots = [...this.names.map((name) => this.bot(name, drawnBot, drawnProfile)), ...this.rooms.map((room) => this.room(room, drawnBot))];
    const read = this.readTimes(bots);
    const found = this.rows(bots, query, read);
    this.followShortcuts(cx);
    const message = this.emptyMessage(found);
    if (spaces().some((space) => space.id === "bots" && !space.named)) run("space.rename", { id: "bots", name: "Bots" });
    return v_flex()
      .id("list")
      .on_size_change((size, cx) => {
        this.width = size.width / (settings().zoom || 1);
        cx.notify();
      })
      .size_full()
      .bg(colors.chrome)
      .px(8)
      .pt(44)
      .pb(8)
      .gap(8)
      .child(h_flex().w_full().flex_none().gap(6).child(h_flex()
        .id("search")
        .tooltip("Search (⌘⇧F)")
        .flex_1()
        .min_w(0)
        .h(34)
        .px(10)
        .gap(8)
        .items_center()
        .rounded(9)
        .bg(colors.raised)
        .text_size(13)
        .on_mouse_down("left", stopWindowDrag)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(colors.dim))
        .child(div().flex_1().min_w(0).child(Input.new(this.search).w_full().text_color(colors.foreground))))
        .child(pauseButton())
        .child(div()
          .id("new-bot")
          .size(34)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(9)
          .cursor_pointer()
          .tooltip("New bot or room")
          .hover((style) => style.bg(colors.hover))
          .on_mouse_down("left", stopWindowDrag)
          .on_click(() => openCreate(this.names))
          .child(svg("mods/workspace-chrome/plus.svg").size(16).text_color(colors.muted))))
      .when(Boolean(this.problem()), (element) => element.child(div().id("problem").flex_none().px(12).py(4).text_size(12).text_color(colors.blocked).child(this.problem() ?? "")))
      .child(v_flex()
        .id("bots")
        .flex_1()
        .min_h(0)
        .gap(2)
        .overflow_y_scroll()
        .on_hover((pointed, cx) => this.point(pointed, cx))
        .children(found)
        .children(this.results.render())
        .when(Boolean(message), (element) => element.child(div().p(12).text_size(13).text_color(colors.muted).child(message ?? ""))))
      .children(askInList())
      .children(pausedNotice())
      .children(movedNotice())
      .child(h_flex()
        .flex_none()
        .items_center()
        .justify_between()
        .children(viewButtons())
        .child(footerButton("switch-layout")
          .tooltip("Back to the main layout")
          .on_click(() => {
            showTabBefore();
            run("layout.switch", { name: mainLayout() });
          })
          .child(svg("mods/workspace-chrome/layers.svg").size(15).flex_none())
          .when(this.width >= widthForLayoutName, (element) => element.child("Herdr"))));
  }
}
