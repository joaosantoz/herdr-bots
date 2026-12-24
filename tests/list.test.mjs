import { register } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
register("./support/hooks.mjs", import.meta.url);
const el = (tag) => {
  const node = { tag, calls: {}, kids: [] };
  const p = new Proxy(node, {
    get(t, k) {
      if (k === "node") return t;
      if (typeof k === "symbol") return undefined;
      if (k === "child") return (c) => (t.kids.push(c), p);
      if (k === "children") return (c) => (t.kids.push(...c), p);
      if (k === "when") return (c, f) => (c ? f(p) : p);
      return (...a) => ((t.calls[k] = a), p);
    },
  });
  return p;
};
const store = {};
const writes = [];
let visible = true,
  layoutNames = ["main"],
  ran = [],
  live = [];
globalThis.S = {
  div: () => el("div"),
  svg: (s) => el(s),
  h_flex: () => el("h"),
  v_flex: () => el("v"),
  Input: { new: () => el("input") },
  InputState: { new: () => ({ on() {}, value: () => "" }) },
  View: class {},
  Textarea: {},
  TextareaState: {},
  TextView: {},
  ScrollHandle: {},
};
const none = () => [];
const H = (globalThis.H = {
  layouts: () => layoutNames,
  props: () => ({ botsRoot: "/b" }),
  run: (...a) => ran.push(a),
  shared: (k) => store[k],
  setShared: (k, v) => {
    store[k] = JSON.parse(JSON.stringify(v));
    writes.push(k);
  },
  spaces: none,
  terminals: () => live,
  agents: none,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
  window: () => (visible === null ? null : { visible }),
  home: () => "/h",
  checking: () => true,
});
for (const k of "exec,openOverlay,closeOverlay,watchFolder,hc,knownAgents,notify,readTextFile,writeTextFile,settings,layout".split(","))
  H[k] = () => {
    throw new Error(k);
  };
const { BotsList } = await import("../mods/bots/list.js");
const at = (s) => new Date(1e12 + s * 1000).toISOString();
const reply = (s) => ({ kind: "reply", text: "hi", time: at(s) }),
  mine = (s) => ({ ...reply(s), kind: "mine" });
const cx = {
  notify() {},
  stop_propagation() {
    this.stopped = true;
  },
  spawn() {},
};
let follows = 0;
let called = [];
const list = Object.assign(new BotsList(), {
  names: ["a", "b"],
  last: {},
  rooms: [],
  version: 0,
  error: null,
  width: 264,
  waiting: { follow() {}, items: () => [], isCalled: (place, name) => called.includes(`${place} ${name}`) },
  changes: {
    follow() {
      follows += 1;
    },
  },
  results: { isActive: () => false, render: () => [] },
  hovered: null,
  search: S.InputState.new(),
});
const all = (e, out = []) => {
  if (!e?.node) return out;
  out.push(e.node);
  e.node.kids.forEach((k) => all(k, out));
  return out;
};
const draw = () => {
  const nodes = all(list.render(cx));
  const id = (n) => n.calls.id?.[0] ?? "";
  return {
    nodes,
    rows: nodes.filter((n) => /^(bot|room)-/.test(id(n))).map(id),
    dots: nodes.filter((n) => id(n).startsWith("unread-")).map((n) => id(n).slice(7)),
    bold: nodes.filter((n) => n.calls.font_bold).length,
    pins: nodes.filter((n) => id(n).startsWith("pin-")),
    find: (x) => nodes.find((n) => id(n) === x),
  };
};
test("whole flow through the real list", () => {
  store["bots.selected"] = "a";
  let v = draw();
  assert.deepEqual(v.dots, []);
  assert.deepEqual(writes, [], "nothing recorded before messages load");
  list.last = { a: reply(1), b: reply(2) };
  list.rooms = [
    { name: "a", members: ["a", "b"], last: { sender: "b", text: "x", time: at(3) } },
    { name: "empty", members: ["a", "b"], last: { sender: null, text: null, time: at(0) } },
  ];
  v = draw();
  assert.deepEqual(v.dots, []);
  assert.deepEqual(writes, ["bots.read"]);
  draw();
  draw();
  assert.equal(writes.length, 1);
  list.last.b = reply(5);
  v = draw();
  assert.deepEqual(v.dots, ["b"]);
  assert.equal(v.bold, 1);
  assert.equal(writes.length, 1);
  list.last.b = mine(6);
  assert.deepEqual(draw().dots, []);
  list.last.b = reply(7);
  assert.deepEqual(draw().dots, ["b"]);
  visible = false;
  store["bots.selected"] = "b";
  assert.deepEqual(draw().dots, ["b"]);
  visible = null;
  assert.deepEqual(draw().dots, ["b"]);
  assert.equal(writes.length, 1);
  visible = true;
  assert.deepEqual(draw().dots, []);
  draw();
  assert.equal(writes.length, 2);
  list.rooms[0].last = { sender: "b", text: "y", time: at(8) };
  assert.deepEqual(draw().dots, ["#a"]);
  list.rooms[0].last = { sender: "", text: "me", time: at(9) };
  assert.deepEqual(draw().dots, []);
  assert.deepEqual(draw().rows, ["room-a", "bot-b", "bot-a", "room-empty"]);
  draw().find("bot-a").calls.on_hover[0](true, cx);
  v = draw();
  assert.equal(v.pins.length, 1);
  assert.equal(v.pins[0].calls.accessibility_label[0], "Pin a");
  v.pins[0].calls.on_click[0]({}, cx);
  assert.equal(cx.stopped, true);
  assert.equal(store["bots.selected"], "b");
  v = draw();
  assert.deepEqual(v.rows, ["bot-a", "room-a", "bot-b", "room-empty"]);
  assert.deepEqual(store["bots.pinned"], ["a"]);
  assert.equal(v.pins[0].calls.tooltip[0], "Unpin");
  v.pins[0].calls.on_click[0]({}, cx);
  assert.deepEqual(draw().rows, ["room-a", "bot-b", "bot-a", "room-empty"]);
  store["bots.pinned"] = ["gone", "#gone"];
  store["bots.read"].gone = 1;
  assert.equal(draw().pins.length, 0);
  draw().find("switch-layout").calls.on_click[0]();
  layoutNames = ["main", "bots", "main-uso"];
  draw().find("switch-layout").calls.on_click[0]();
  assert.deepEqual(
    ran.map((r) => r[1].name),
    ["main", "main-uso"],
  );
});
test("each draw of the list looks for a change of model that the window asked for", () => {
  follows = 0;
  draw();
  assert.equal(follows, 1);
});

const terminal = (name, status, msg = null) => ({ state: "live", name, cwd: `/b/${name}`, address: `t-${name}`, status, report: { msg } });
const secondLine = (name) => {
  const [, words] = draw().find(`bot-${name}`).kids;
  const line = words.node.kids[1]?.node;
  const [label] = line?.kids.filter((kid) => kid.node.calls.id?.[0] === `needs-you-${name}`) ?? [];
  const text = line?.kids.find((kid) => kid.node.calls.flex_1).node;
  return text && { label: label && `${label.node.kids[0]} in ${label.node.calls.text_color[0]}`, text: text.kids[0], color: text.calls.text_color[0] };
};
const open = (terminals, last = { a: reply(1), b: reply(2) }) => {
  live = terminals;
  store["bots.unknown"] = {};
  Object.assign(list, { last, rooms: [] });
};
test("a bot that waits for the user says so in its row, with the reason", () => {
  open([terminal("a", "blocked", "Permission to run\n  my_script.sh"), terminal("b", "error")]);
  assert.deepEqual(secondLine("a"), { label: "Needs you in blocked", text: "Permission to run my_script.sh", color: "muted" });
  assert.deepEqual(secondLine("b"), { label: "Needs you in blocked", text: "", color: "muted" });
});
test("a bot that called the user says so in its row, and so does the room where it called", () => {
  open([terminal("a", "idle"), terminal("b", "idle")]);
  called = ["chat a", "room team"];
  list.rooms = [{ name: "team", members: ["a", "b"], last: { sender: "b", text: "x", time: at(3) } }];
  assert.deepEqual(secondLine("a"), { label: "Needs you in blocked", text: "hi", color: "muted" });
  assert.equal(secondLine("b").label, undefined);
  assert.ok(draw().find("needs-you-team"));
  open([terminal("b", "idle")]);
  assert.deepEqual(secondLine("a"), { label: "Needs you in blocked", text: "Offline", color: "muted" });
  called = [];
  list.rooms = [];
});
test("a bot that is off says Offline, also before its first message", () => {
  open([terminal("b", "idle")], { a: reply(1) });
  assert.deepEqual(secondLine("a"), { label: undefined, text: "Offline", color: "muted" });
  open([], {});
  assert.deepEqual(secondLine("a"), { label: undefined, text: "Offline", color: "muted" });
});
test("a folder that came back asks its own question", () => {
  open([]);
  store["bots.unknown"] = { a: 1 };
  assert.deepEqual(secondLine("a"), { label: undefined, text: "Same bot or a new one?", color: "blocked" });
});
test("a bot that works or is free, and a room with a blocked bot, keep the last message", () => {
  open([terminal("a", "working", "Running the tests"), terminal("b", "idle")]);
  assert.deepEqual(secondLine("a"), { label: undefined, text: "hi", color: "muted" });
  assert.deepEqual(secondLine("b"), { label: undefined, text: "hi", color: "muted" });
  open([terminal("a", "blocked", "Permission")]);
  list.rooms = [{ name: "team", members: ["a", "b"], last: { sender: "b", text: "x", time: at(3) } }];
  const [, words] = draw().find("room-team").kids;
  assert.ok(all(words).some((node) => node.kids[0] === "b: x"));
});
test("in the row of a room, the bot that works there comes first", () => {
  open([terminal("a", "idle"), terminal("b", "working"), terminal("c", "working")]);
  list.rooms = [{ name: "team", members: ["a", "b", "c"], last: { sender: "", text: "x", time: at(3) } }];
  store["bots.places"] = { b: { room: "other" }, c: { room: "team" } };
  const pictures = () => all({ node: draw().find("room-team") }).map((node) => node.calls.id?.[0]).filter((id) => id?.startsWith("avatar-"));
  assert.deepEqual(pictures(), ["avatar-c-26", "avatar-a-26"]);
  store["bots.places"] = {};
  assert.deepEqual(pictures(), ["avatar-a-26", "avatar-b-26"]);
});
test("one arc turns around the whole picture of a room, and a bot that needs the user comes before one that works", () => {
  const arcs = () => all({ node: draw().find("room-team") }).filter((node) => node.calls.spin).map((node) => [node.calls.size[0], node.calls.text_color[0]]);
  open([terminal("a", "working"), terminal("b", "working")]);
  list.rooms = [{ name: "team", members: ["a", "b"], last: { sender: "", text: "x", time: at(3) } }];
  store["bots.places"] = { a: { room: "team" }, b: { room: "team" } };
  assert.deepEqual(arcs(), [[46, "working"]]);
  open([terminal("a", "working"), terminal("b", "blocked", "Permission")]);
  list.rooms = [{ name: "team", members: ["a", "b"], last: { sender: "", text: "x", time: at(3) } }];
  assert.deepEqual(arcs(), [[46, "blocked"]]);
  store["bots.places"] = {};
  open([terminal("a", "working"), terminal("b", "idle")]);
  list.rooms = [{ name: "team", members: ["a", "b"], last: { sender: "", text: "x", time: at(3) } }];
  assert.deepEqual(arcs(), []);
});
