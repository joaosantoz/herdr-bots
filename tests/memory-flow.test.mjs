import { registerHooks } from "node:module";
const S = new URL("./support/memory-", import.meta.url).href;
registerHooks({
  resolve(s, c, n) {
    const m = { "gpui-kit": "kit.mjs", "gpui-base": "kit.mjs", herdr: "herdr.mjs", "fs/promises": "herdr.mjs" }[s];
    return m ? { url: S + m, shortCircuit: true } : n(s, c);
  },
});
const { Questions } = await import("../mods/bots/questions.js");
const { BotsChat } = await import("../mods/bots/chat.js");
const { readDraft } = await import("../mods/bots/drafts.js");
const { world } = await import(S + "herdr.mjs");
import test from "node:test";
import assert from "node:assert/strict";
const tick = () => new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r))));
const line = (type, uuid, text, time = "2020-01-01T00:00:00Z") =>
  JSON.stringify({ type, uuid, timestamp: time, message: { content: type === "user" ? text : [{ type: "text", text }] } });
function setup(statuses = { editor: "idle", reviewer: "idle" }) {
  world.sent = [];
  world.code = 0;
  world.hold = null;
  Object.assign(world.shared, { "bots.selected": "editor", "bots.outgoing": {}, "bots.usedRecords": {} });
  world.terminals = Object.keys(statuses).map((name) => ({ address: "t-" + name, name, state: "live", cwd: "/h/b/" + name }));
  world.agents = Object.entries(statuses).map(([name, status]) => ({ address: "t-" + name, status }));
  world.transcript = [line("user", "u1", "hi **there**"), line("assistant", "a1", "one\n\n`two`")].join("\n");
  const timers = [];
  const cx = {
    clip: null,
    notify() {},
    spawn: (f) => {
      f(cx);
    },
    write_to_clipboard(t) {
      cx.clip = t;
    },
    timer: { every() {}, after: (_m, f) => timers.push(f) },
  };
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  return { chat, cx, timers, draw: () => chat.render(cx) };
}
const status = (name, s) => {
  world.agents.find((a) => a.address === "t-" + name).status = s;
};
const walk = (n, out = []) => {
  if (typeof n === "string") out.push({ text: n });
  if (!n || !n.kids) return out;
  out.push(n);
  n.kids.forEach((k) => walk(k, out));
  return out;
};
const call = (n, k) => n.calls?.find((c) => c[0] === k)?.[1];
const byId = (tree, id) => walk(tree).find((n) => call(n, "id") === id);
const texts = (tree) =>
  walk(tree)
    .filter((n) => typeof n.text === "string")
    .map((n) => n.text);
async function ready(s) {
  s.draw();
  await tick();
  await tick();
  return s.draw();
}

test("copy keeps markdown, confirms, resets", async () => {
  const s = setup();
  const t = await ready(s);
  call(byId(t, "copy-a1-0"), "on_click")({}, s.cx);
  assert.equal(s.cx.clip, "one\n\n`two`");
  assert.equal(call(byId(s.draw(), "copy-a1-0"), "tooltip"), "Copied");
  s.timers[0](s.cx);
  assert.equal(call(byId(s.draw(), "copy-a1-0"), "tooltip"), "Copy");
});
test("hover changes only opacity", async () => {
  const s = setup();
  const t = await ready(s);
  const shape = (x) =>
    JSON.stringify(
      walk(x).map((n) => [
        n.tag,
        n.text,
        n.calls?.filter((c) => c[0] !== "opacity").map((c) => [c[0], typeof c[1] === "function" ? "f" : typeof c[1] === "object" ? "o" : c[1]]),
      ]),
    );
  const before = shape(t);
  call(byId(t, "row-u1"), "on_hover")(true, s.cx);
  assert.equal(s.chat.hovered, "u1");
  assert.equal(shape(s.draw()), before);
  call(byId(t, "row-a1-0"), "on_hover")(true, s.cx);
  call(byId(t, "row-u1"), "on_hover")(false, s.cx);
  assert.equal(s.chat.hovered, "a1-0");
});
test("remember twice then switch: one bot, once, draft kept", async () => {
  const s = setup();
  s.draw();
  await tick();
  await tick();
  s.chat.message.v = "half typed";
  const t = s.draw();
  const press = call(byId(t, "remember-a1-0"), "on_click");
  press({}, s.cx);
  press({}, s.cx);
  assert.equal(s.chat.message.v, "half typed");
  world.shared["bots.selected"] = "reviewer";
  s.draw();
  s.draw();
  await tick();
  s.draw();
  await tick();
  assert.equal(world.sent.length, 1);
  assert.equal(world.sent[0][3], "t-editor");
  assert.match(world.sent[0][4], /^Save this .*\n\n> one\n>\n> `two`$/);
  assert.equal(readDraft("chat editor"), "half typed");
});
test("switch before the next draw still uses the drawn bot", async () => {
  const s = setup();
  const t = await ready(s);
  world.shared["bots.selected"] = "reviewer";
  call(byId(t, "remember-u1"), "on_click")({}, s.cx);
  s.draw();
  await tick();
  assert.deepEqual(
    world.sent.map((a) => a[3]),
    ["t-editor"],
  );
});
for (const st of ["blocked", "error"])
  test("no remember when " + st, async () => {
    const s = setup();
    await ready(s);
    const old = s.draw();
    status("editor", st);
    const t = s.draw();
    assert.equal(call(byId(t, "remember-u1"), "on_click"), undefined);
    call(byId(old, "remember-u1"), "on_click")({}, s.cx);
    s.chat.question = { options: [{ free: true, label: "x" }], text: "q" };
    s.draw();
    await tick();
    assert.equal(world.sent.filter((a) => a[0] === "send").length, 0);
  });
test("offline", async () => {
  const s = setup();
  await ready(s);
  world.terminals = [];
  assert.equal(call(byId(s.draw(), "remember-u1"), "on_click"), undefined);
});
test("working sends now, starting waits", async () => {
  const s = setup({ editor: "working" });
  const t = await ready(s);
  call(byId(t, "remember-u1"), "on_click")({}, s.cx);
  s.draw();
  await tick();
  assert.equal(world.sent.length, 1);
  const z = setup({ editor: "starting" });
  const u = await ready(z);
  call(byId(u, "remember-u1"), "on_click")({}, z.cx);
  z.draw();
  await tick();
  assert.equal(world.sent.length, 0);
  status("editor", "idle");
  z.draw();
  z.draw();
  await tick();
  assert.equal(world.sent.length, 1);
});
test("waiting request equal to an older recorded one is not dropped", async () => {
  const s = setup({ editor: "starting" });
  await ready(s);
  s.chat.request("editor", "hi **there**", null, s.cx);
  await s.chat.load("editor", s.cx);
  assert.equal(s.chat.outgoing.editor.length, 1);
});
test("recorded request leaves outgoing", async () => {
  const s = setup();
  const t = await ready(s);
  call(byId(t, "remember-u1"), "on_click")({}, s.cx);
  s.draw();
  await tick();
  world.transcript += "\n" + line("user", "u2", world.sent[0][4], new Date().toISOString());
  await s.chat.load("editor", s.cx);
  assert.equal(s.chat.outgoing.editor.length, 0);
});
test("message field unchanged", async () => {
  const s = setup();
  await ready(s);
  s.chat.showMemory = true;
  s.chat.message.v = "hello";
  s.chat.submit({}, s.cx);
  assert.equal(s.chat.showMemory, false);
  assert.equal(s.chat.message.v, "");
  s.draw();
  await tick();
  assert.deepEqual(world.sent, [["send", "--json", "--", "t-editor", "hello"]]);
});
test("memory note", async () => {
  const s = setup();
  await ready(s);
  s.chat.showMemory = true;
  s.draw();
  await tick();
  const m = s.chat.memory;
  s.chat.message.v = "draft";
  m.note.v = "likes tea";
  s.draw();
  m.note.h.submit({}, s.cx);
  m.note.h.submit({}, s.cx);
  assert.equal(s.chat.showMemory, true);
  assert.equal(s.chat.message.v, "draft");
  assert.equal(m.note.v, "");
  s.draw();
  await tick();
  assert.equal(world.sent.length, 1);
  assert.ok(texts(s.draw()).includes("Sent to editor"));
  status("editor", "working");
  assert.ok(texts(s.draw()).includes("Sent. editor is working on it"));
  status("editor", "blocked");
  assert.ok(texts(s.draw()).includes("Sent. editor needs you"));
  status("editor", "idle");
  assert.ok(!texts(s.draw()).some((x) => x.startsWith("Sent")));
});
test("memory drafts per bot, kept when blocked", async () => {
  const s = setup();
  await ready(s);
  s.chat.showMemory = true;
  s.draw();
  const m = s.chat.memory;
  m.note.v = "for editor";
  s.draw();
  world.shared["bots.selected"] = "reviewer";
  s.draw();
  assert.equal(m.note.v, "");
  m.note.v = "for reviewer";
  s.draw();
  world.shared["bots.selected"] = "editor";
  s.draw();
  assert.equal(m.note.v, "for editor");
  status("editor", "blocked");
  m.note.h.submit({}, s.cx);
  assert.equal(m.note.v, "for editor");
  await tick();
  assert.equal(world.sent.filter((a) => a[0] === "send").length, 0);
});
test("failed send", async () => {
  const s = setup();
  await ready(s);
  s.chat.showMemory = true;
  s.draw();
  world.code = 1;
  s.chat.memory.note.v = "x";
  s.chat.memory.submit(s.cx);
  s.draw();
  await tick();
  assert.ok(texts(s.draw()).some((x) => x.startsWith("May not have arrived")));
});
