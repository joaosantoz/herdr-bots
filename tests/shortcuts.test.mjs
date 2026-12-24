import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find } = await import("gpui-kit");
const source = "../mods/bots/";
const { Requests, Shortcuts, messageKeys, onScreen } = await import(source + "shortcuts.js");
const { BotsList } = await import(source + "list.js");
const { RoomChat } = await import(source + "room.js");
const { Conversation } = await import(source + "conversation.js");
const { inboxButton, viewButtons } = await import(source + "views.js");

let bound = [];
let passed = 0;
let focused = false;
const cx = {
  notify() {},
  sleep: async () => {},
  spawn: (work) => work(cx),
  focus_handle: () => ({ focus() {}, is_focused: () => focused }),
  bind_keys: (bindings) => (bound = bindings).length,
  propagate: () => (passed += 1),
};
const settle = () => new Promise((done) => setTimeout(done, 0));
const actionsOf = (element) => Object.fromEntries(element.node.calls.filter(([name]) => name === "on_action").map(([, [name, run]]) => [name, () => run({}, cx)]));
const asked = () => world.shared["bots.shortcut"]?.name;

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz`, { recursive: true });
  Object.assign(world, { shared: { "bots.view": "chat" }, bots: {}, window: { visible: true }, props: { botsRoot: "~/botz" } });
  [bound, passed, focused, onScreen.stop] = [[], 0, false, null];
});
after(() => rmSync(world.home, { recursive: true, force: true }));

function start() {
  const keys = new Shortcuts();
  keys.init(cx);
  const root = keys.wrap("chat", { node: { calls: [], kids: [] } });
  const actions = Object.fromEntries(root.node.calls.filter(([name]) => name === "on_action").map(([, [name, run]]) => [name, run]));
  return { keys, press: (name) => actions[`bots_${name}`]({}, cx) };
}

test("each key is bound inside the app only, in and out of a text field", () => {
  start();
  assert.deepEqual([...new Set(bound.map(({ keystroke }) => keystroke))], ["cmd-shift-up", "cmd-shift-down", "cmd-shift-i", "cmd-shift-o", "cmd-shift-f", "cmd-shift-.", "cmd->"]);
  assert.deepEqual([...new Set(bound.map(({ context }) => context))], ["BotsKeys", "BotsKeys > Input", "BotsMessage > Input"]);
});

test("Inbox, board and search work with the focus anywhere", () => {
  const { press } = start();
  press("inbox");
  assert.equal(world.shared["bots.inbox"], true);
  press("board");
  assert.equal(world.shared["bots.view"], "board");
  press("search");
  assert.equal(asked(), "search");
  assert.equal(passed, 0);
});

test("previous, next and stop do nothing in another field, and leave the key to it", () => {
  const { press } = start();
  ["previous", "next", "stop"].forEach(press);
  assert.equal(asked(), undefined);
  assert.equal(passed, 3);
});

test("with no field, previous, next and stop work", () => {
  const { press } = start();
  focused = true;
  for (const name of ["previous", "next", "stop"]) {
    press(name);
    assert.equal(asked(), name);
  }
});

test("in the message field, previous and next work only while it is empty, and stop always", () => {
  let text = "hello";
  const actions = actionsOf(messageKeys({ value: () => text }, "field"));
  actions.bots_message_previous();
  actions.bots_message_next();
  assert.equal(asked(), undefined);
  assert.equal(passed, 2);
  actions.bots_message_stop();
  assert.equal(asked(), "stop");
  text = "";
  actions.bots_message_previous();
  assert.equal(asked(), "previous");
  actions.bots_message_next();
  assert.equal(asked(), "next");
});

test("the part that asks is drawn again", () => {
  let drawn = 0;
  const { keys } = start();
  keys.press("search", { ...cx, notify: () => (drawn += 1) });
  assert.equal(drawn, 1);
});

test("a request is taken once, by the part that handles it, and not after a restart", () => {
  const { press } = start();
  const requests = new Requests();
  press("search");
  assert.equal(new Requests().take(["search"]), null);
  assert.equal(requests.take(["search"]), "search");
  assert.equal(requests.take(["search"]), null);
});

function list(keys) {
  return Object.assign(new BotsList(), { shown: keys, search: { focused: 0, focus() { this.focused += 1; } } });
}

test("previous and next follow the order on the screen, with rooms, and go around", () => {
  const view = list(["#plans", "ana", "bia"]);
  const go = (by) => {
    view.step(by);
    return world.shared["bots.selected"];
  };
  world.shared["bots.selected"] = "#plans";
  assert.deepEqual([go(1), go(1), go(1), go(-1)], ["ana", "bia", "#plans", "bia"]);
  world.shared["bots.selected"] = "hidden";
  assert.equal(go(1), "#plans");
  world.shared["bots.selected"] = "hidden";
  assert.equal(go(-1), "bia");
});

test("the chats of a closed group are skipped", () => {
  const view = list([]);
  view.row = () => null;
  view.toggleGroup = () => {};
  world.shared["bots.closedGroups"] = ["category-A"];
  const conversations = new Map([["ana", { name: "ana" }], ["bia", { name: "bia" }]]);
  view.group({ id: "category-A", title: "A", keys: ["ana"] }, conversations, {});
  view.group({ id: "others", title: "Others", keys: ["bia"] }, conversations, {});
  assert.deepEqual(view.shown, ["bia"]);
});

test("the request of the search focuses the field of the list", async () => {
  const view = list([]);
  view.requests = new Requests();
  start().press("search");
  view.followShortcuts(cx);
  await settle();
  assert.equal(view.search.focused, 1);
});

test("stop is the Stop button of the room, only while it is drawn", () => {
  const room = Object.assign(new RoomChat(), { message: { value: () => "" }, stop: () => (passed = "stopped") });
  room.buttons(false);
  assert.equal(onScreen.stop, null);
  const buttons = room.buttons(true);
  assert.ok(find(buttons, "stop"));
  onScreen.stop(cx);
  assert.equal(passed, "stopped");
});

test("the tooltips show the keys", () => {
  const tooltips = (element) => element.node.calls.filter(([name]) => name === "tooltip").map(([, [text]]) => text).concat(element.node.kids.flatMap((kid) => (kid?.node ? tooltips(kid) : [])));
  assert.deepEqual(tooltips(inboxButton()), ["Inbox (⌘⇧I)"]);
  assert.ok(viewButtons().flatMap(tooltips).includes("Board (⌘⇧O)"));
});

test("a request that waited, or was made in another chat, is dropped", (context) => {
  const { press } = start();
  const requests = new Requests();
  let now = 1000;
  context.mock.method(Date, "now", () => now);
  world.shared["bots.selected"] = "ana";
  press("search");
  now += 5000;
  assert.equal(requests.take(["search"]), null);
  press("search");
  world.shared["bots.selected"] = "bia";
  assert.equal(requests.take(["search"]), null);
});

test("after a switch the message field has the keyboard, and without one the chat keeps it", async () => {
  const done = [];
  const view = Object.assign(new Conversation(), {
    takeFocus: () => done.push("chat"),
    chat: { message: { focus: () => done.push("bot field") } },
    room: { message: { focus: () => done.push("room field") } },
    keysPlace: "ana chat",
  });
  view.current = () => (world.shared["bots.selected"].startsWith("#") ? view.room : view.chat);
  const go = async (selected, message) => {
    world.shared["bots.selected"] = selected;
    onScreen.message = message;
    view.followShortcuts(cx);
    await settle();
  };
  world.shared["bots.shortcut"] = { name: "next", at: Date.now(), turn: 1 };
  await go("ana", true);
  await go("#plans", true);
  await go("ana", true);
  await go("bia", false);
  await go("bia", false);
  assert.deepEqual(done, ["room field", "bot field", "chat"]);
  world.shared["bots.view"] = "board";
  await go("bia", false);
  assert.deepEqual(done, ["room field", "bot field", "chat", "chat"]);
});

test("a click, a width change or an old key never move the keyboard", async (context) => {
  let now = 1000;
  context.mock.method(Date, "now", () => now);
  const done = [];
  const view = Object.assign(new Conversation(), { takeFocus: () => done.push("chat"), keysPlace: "ana chat" });
  view.current = () => ({ message: { focus: () => done.push("field") } });
  const go = async (selected) => {
    world.shared["bots.selected"] = selected;
    view.followShortcuts(cx);
    await settle();
  };
  await go("bia");
  focused = true;
  start().press("next");
  now += 5000;
  await go("ana");
  start().press("next");
  world.shared["bots.inboxCovers"] = true;
  await go("ana");
  assert.deepEqual(done, []);
});

test("when a hidden terminal loses the keyboard, it goes to the message field, or to the chat of an offline bot", async () => {
  const done = [];
  const view = Object.assign(new Conversation(), { takeFocus: () => done.push("chat"), guard: { follow: () => true } });
  view.current = () => ({ message: { focus: () => done.push("field") } });
  const guard = async (message) => {
    onScreen.message = message;
    view.guardTerminals(cx);
    await settle();
  };
  await guard(true);
  await guard(false);
  assert.deepEqual(done, ["field", "chat"]);
  world.shared["bots.view"] = "board";
  await guard(false);
  assert.deepEqual(done, ["field", "chat"]);
});
