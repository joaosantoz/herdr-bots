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
  blocked = [];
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
  terminals: none,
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
const list = Object.assign(new BotsList(), {
  names: ["a", "b"],
  last: {},
  rooms: [],
  version: 0,
  error: null,
  width: 264,
  waiting: { follow() {}, items: () => [] },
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
