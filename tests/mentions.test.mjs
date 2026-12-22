import { register } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
register("./support/hooks.mjs", import.meta.url);
const el = (tag) => {
  const node = { tag, calls: {}, actions: {}, kids: [] };
  const p = new Proxy(node, {
    get(t, k) {
      if (k === "node") return t;
      if (typeof k === "symbol") return undefined;
      if (k === "child") return (c) => (t.kids.push(c), p);
      if (k === "children") return (c) => (t.kids.push(...c), p);
      if (k === "when") return (c, f) => (c ? f(p) : p);
      if (k === "on_action") return (a, f) => ((t.actions[a] = f), p);
      return (...a) => ((t.calls[k] = a), p);
    },
  });
  return p;
};
const store = {};
class State {
  constructor() {
    this.text = "";
    this.at = 0;
    this.to = 0;
    this.handlers = {};
  }
  set_auto_grow() {}
  focus() {}
  value() {
    return this.text;
  }
  set_value(v) {
    this.text = v;
    this.at = this.to = 0;
  }
  selected_range() {
    return { start: this.at, end: this.to };
  }
  set_selected_range({ start, end }) {
    this.at = start;
    this.to = end;
  }
  replace(v) {
    this.text = this.text.slice(0, this.at) + v + this.text.slice(this.to);
    this.at = this.to = this.at + v.length;
  }
  on(e, h) {
    this.handlers[e] = h;
  }
  type(v) {
    for (const c of v) {
      this.replace(c);
      this.handlers.change({}, cx);
    }
  }
  enter(event = {}) {
    this.replace("\n");
    this.handlers.change({}, cx);
    this.handlers.submit(event, cx);
  }
}
const bound = [];
const cx = { notify() {}, stop_propagation() {}, spawn: (f) => f(cx), bind_keys: (b) => bound.push(b) };
globalThis.S = {
  div: () => el("div"),
  svg: (s) => el(s),
  h_flex: () => el("h"),
  v_flex: () => el("v"),
  View: class {},
  Input: {},
  InputState: {},
  TextView: { markdown: () => el("md") },
  Textarea: { new: () => el("textarea") },
  TextareaState: { new: () => new State() },
  ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 1 }), content_size: () => ({ height: 1 }) }) },
};
const H = (globalThis.H = {
  props: () => ({ botsRoot: "/b" }),
  shared: (k) => store[k],
  setShared: (k, v) => {
    store[k] = v;
  },
  terminals: () => [],
  agents: () => [],
  window: () => null,
  home: () => "/h",
  checking: () => true,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
});
for (const k of "exec,openOverlay,closeOverlay,watchFolder,hc,knownAgents,notify,readTextFile,writeTextFile,settings,layout,layouts,run,spaces".split(","))
  H[k] = () => {
    throw new Error(k);
  };
const { activeMention, mentionOptions, highlightedIndex, mentionReplacement, followDismissed } = await import("../mods/bots/mentions.js");
const { mentionedBots } = await import("../mods/bots/rooms.js");
const { RoomChat } = await import("../mods/bots/room.js");
const at = (marked) => {
  const cursor = marked.indexOf("|");
  return [marked.replace("|", ""), cursor];
};
const active = (marked) => activeMention(...at(marked));
const insert = (marked, name) => {
  const [text, cursor] = at(marked);
  const m = activeMention(text, cursor);
  const r = mentionReplacement(m, cursor, name, text);
  const out = text.slice(0, r.range.start) + r.text + text.slice(r.range.end);
  const c = r.range.start + r.text.length;
  return out.slice(0, c) + "|" + out.slice(c);
};
const names = (q, m) => mentionOptions(q, m).map((o) => o.name);

test("start, middle, punctuation, new line", () => {
  assert.deepEqual(active("@|"), { start: 0, query: "" });
  assert.deepEqual(active("@Bo|"), { start: 0, query: "bo" });
  assert.equal(insert("hi @bo| there", "bot"), "hi @bot |there");
  assert.equal(insert("@bo|b x", "bot"), "@bot |b x");
  for (const b of ["(", ",", ":", "\n", '"', " "]) assert.deepEqual(active(`x${b}@a|`), { start: 2, query: "a" });
  assert.equal(active("@bo |"), null);
  assert.equal(active("|@bo"), null);
  assert.equal(active("no|"), null);
});
test("email, path and double at", () => {
  for (const t of ["me@ex|", "me.@ex|", "a/@b|", "a-@b|", "@@b|"]) assert.equal(active(t), null);
});
test("accents and emoji before", () => {
  assert.equal(insert("é😀 café @bo| fim", "bot"), "é😀 café @bot |fim");
  assert.equal(active("é😀 @b|").start, 4);
});
test("filter, no match, hyphens", () => {
  assert.deepEqual(names("", ["editor", "bot"]), ["editor", "bot", "everyone"]);
  assert.deepEqual(names("b", ["editor", "Bot"]), ["Bot"]);
  assert.deepEqual(names("zz", ["editor"]), []);
  assert.deepEqual(names("code-r", ["code-review", "code"]), ["code-review"]);
  assert.equal(insert("@code-r|", "code-review"), "@code-review |");
  assert.equal(highlightedIndex(mentionOptions("bot", ["bottom", "bot"]), "bot", null), 1);
});
test("members named all or everyone", () => {
  assert.deepEqual(
    mentionOptions("", ["all", "b"]).map((o) => [o.name, o.wholeRoom]),
    [
      ["all", false],
      ["b", false],
      ["everyone", true],
    ],
  );
  assert.deepEqual(
    mentionOptions("", ["everyone", "b"]).map((o) => [o.name, o.wholeRoom]),
    [
      ["everyone", false],
      ["b", false],
      ["all", true],
    ],
  );
  assert.deepEqual(names("", ["everyone", "all"]), ["everyone", "all"]);
});
test("everything offered is understood by mentionedBots", () => {
  for (const m of [
    ["editor", "code-review", "x_1"],
    ["all", "b"],
    ["everyone", "b"],
    ["all", "everyone"],
    ["my.bot", "ok"],
  ])
    for (const o of mentionOptions("", m)) assert.deepEqual(mentionedBots(`oi @${o.name} x`, m), o.wholeRoom ? m : [o.name]);
  for (const t of ["me@bot", "a @bot", "é@bot", "(@bot", "-@bot", "/@bot", "@@bot", "_@bot", "9@bot"])
    assert.equal(Boolean(activeMention(t, t.length)), mentionedBots(t, ["bot", "c"]).length === 1, t);
});
test("dismissed mention is followed through edits", () => {
  const d = { start: 3, text: "hi @b" };
  assert.equal(followDismissed(d, "hi @bo").start, 3);
  assert.equal(followDismissed(d, "hey hi @b").start, 7);
  assert.equal(followDismissed(d, "hi "), null);
  assert.equal(followDismissed(null, "x"), null);
});
const open = () => {
  store["bots.rooms"] = { r: ["editor", "bot", "bot-2"] };
  const room = new RoomChat();
  room.init(cx);
  Object.assign(room, { name: "r", loaded: true, messages: [], sent: [] });
  room.send = (t) => {
    room.sent.push(t);
    room.mentions.forget();
    room.message.set_value("");
  };
  return room;
};
const tree = (room) => room.mentions.render(el("field")).node;
test("room flow", () => {
  const room = open(),
    m = room.message;
  m.type("hi @b");
  let t = tree(room);
  assert.equal(t.calls.key_context[0], "MentionMenu");
  assert.equal(t.kids[1].node.kids.length, 2);
  t.actions.mention_down({}, cx);
  m.enter();
  assert.equal(m.value(), "hi @bot-2 ");
  assert.deepEqual(room.sent, []);
  assert.equal(tree(room).calls.key_context, undefined);
  m.enter();
  assert.deepEqual(room.sent, ["hi @bot-2"]);
  m.type("@b");
  tree(room).actions.mention_up({}, cx);
  tree(room).actions.mention_tab({}, cx);
  assert.equal(m.value(), "@bot-2 ");
  m.set_value("");
  m.type("@");
  tree(room).actions.mention_escape({}, cx);
  assert.equal(tree(room).kids.length, 1);
  m.type("b");
  assert.equal(tree(room).kids.length, 1);
  m.type(" @");
  assert.equal(tree(room).kids.length, 2);
  m.set_value("");
  m.type("x @b");
  tree(room).actions.mention_escape({}, cx);
  m.enter();
  assert.deepEqual(room.sent.at(-1), "x @b");
  m.type("x @b");
  assert.equal(tree(room).kids.length, 2, "same position in the next message opens again");
  tree(room).kids[1].node.kids[1].node.calls.on_click[0]({}, cx);
  assert.equal(m.value(), "x @bot-2 ");
  m.set_value("");
  m.type("@zzz");
  assert.equal(tree(room).kids.length, 1);
  m.enter();
  assert.equal(room.sent.at(-1), "@zzz");
  m.set_value("");
  m.type("@b");
  const n = room.sent.length;
  m.enter({ shift: true });
  assert.equal(m.value(), "@b\n");
  assert.equal(room.sent.length, n);
  m.set_value("");
  m.type("@");
  m.enter();
  assert.equal(m.value(), "@editor ");
  m.set_value("");
  m.type("@b");
  m.set_selected_range({ start: 0, end: 0 });
  tree(room).calls;
  room.mentions.refresh(cx);
  assert.equal(tree(room).kids.length, 1);
  assert.ok(bound.length > 0);
});
test("existing: member with capitals", () => {
  assert.deepEqual(mentionedBots("@Everyone", ["Everyone", "b"]), ["Everyone", "b"]);
});
