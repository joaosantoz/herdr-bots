import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { Conversation } = await import("../mods/bots/conversation.js");
const { chooseFound } = await import("../mods/bots/found.js");

const cx = {
  new: () => ({}),
  notify() {},
  spawn: (work) => new Promise((resolve) => setImmediate(resolve)).then(() => work(cx)),
  sleep: (time) => new Promise((resolve) => sleeps.push({ time, resolve })),
  timer: { every(time, work) { if (time === 1500) tick ??= () => work(cx); }, after() {} },
};
const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/editor`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const shown = () => chat.items.filter((item) => item.kind === "mine").map((item) => item.text);
const waiting = () => chat.outgoingOf("editor").map(({ text, state }) => [text, state]);
const hiddenBy = {
  "the board": { "bots.view": "board" },
  "a room": { "bots.selected": "#launch" },
  "the Inbox over it": { "bots.inbox": true, "bots.inboxCovers": true },
};
let chat;
let tick;
let changes;
let sleeps;
let records = 0;

function record(text) {
  records += 1;
  appendFileSync(`${transcript()}/s.jsonl`, `${JSON.stringify({ type: "user", uuid: `record-${records}`, timestamp: new Date().toISOString(), message: { content: text } })}\n`);
}

async function until(isDone, what) {
  for (let look = 0; look < 6000; look += 1) {
    if (isDone()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(what);
}

async function fileChanges() {
  await until(() => changes.length > 0, "the chat follows the files");
  const watched = changes.splice(0);
  watched.forEach((resolve) => resolve([transcript()]));
  await until(() => changes.length > 0, "the chat follows the files again");
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  mkdirSync(transcript(), { recursive: true });
  changes = [];
  sleeps = [];
  Object.assign(world, {
    shared: { "bots.agents": { editor: "claude" }, "bots.selected": "editor" },
    bots: { editor: "idle" },
    hc: [],
    onHc: null,
    failedHc: null,
    screen: null,
    notified: [],
    props: { botsRoot: "~/botz" },
    watchFolder: () => Object.assign(new Promise((resolve) => changes.push(resolve)), { cancel() {} }),
  });
  record("first");
  tick = null;
  const conversation = new Conversation();
  conversation.init(cx);
  chat = conversation.chat;
  chat.render(cx);
  await until(() => shown().length === 1, "the chat opens");
});
afterEach(() => {
  chat.opening = null;
});
after(() => {
  world.watchFolder = null;
  rmSync(world.home, { recursive: true, force: true });
});

for (const [what, shared] of Object.entries(hiddenBy)) {
  test(`a chat hidden by ${what} doesn't read, and reads what it missed when it comes back`, async () => {
    const before = { ...world.shared };
    Object.assign(world.shared, shared);
    record("second");
    await fileChanges();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(shown(), ["first"]);
    world.shared = before;
    chat.render(cx);
    await until(() => shown().length === 2, "the chat reads what it missed");
    assert.deepEqual(shown(), ["first", "second"]);
  });
}

for (const view of ["chat", "", "a view that is gone", "inbox"]) {
  test(`a chat on the screen reads each change, with the saved view "${view}"`, async () => {
    world.shared["bots.view"] = view;
    record("second");
    await fileChanges();
    await until(() => shown().length === 2, "the chat reads the change");
  });
}

test("a chat that missed nothing doesn't read again when it comes back", async () => {
  world.shared["bots.view"] = "board";
  world.shared["bots.view"] = "chat";
  const { items } = chat;
  chat.render(cx);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(chat.items, items);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 150));

function countReadings() {
  const read = chat.load.bind(chat);
  const names = [];
  chat.load = (name, cx) => {
    names.push(name);
    return read(name, cx);
  };
  return names;
}

async function missOne() {
  world.shared["bots.view"] = "board";
  record("missed");
  await fileChanges();
  await settled();
}

test("coming back reads once, also when the status changed and the chat is drawn many times", async () => {
  await missOne();
  world.bots.editor = "working";
  world.shared["bots.view"] = "chat";
  const readings = countReadings();
  chat.render(cx);
  chat.render(cx);
  await settled();
  chat.render(cx);
  await settled();
  assert.deepEqual(readings, ["editor"]);
});

test("coming back to another bot reads only that bot, once", async () => {
  mkdirSync(`${world.home}/botz/scout`, { recursive: true });
  world.bots.scout = "idle";
  await missOne();
  Object.assign(world.shared, { "bots.view": "chat", "bots.selected": "scout" });
  const readings = countReadings();
  chat.render(cx);
  await settled();
  assert.deepEqual(readings, ["scout"]);
});

const reasons = {
  "a new status": () => (world.bots.editor = "working"),
  "a message chosen in the search": () => chooseFound("editor", { id: "record-0", time: new Date().toISOString() }),
};
for (const [what, change] of Object.entries(reasons)) {
  test(`${what} reads the chat on the screen once`, async () => {
    const readings = countReadings();
    change();
    chat.render(cx);
    chat.render(cx);
    await settled();
    assert.deepEqual(readings, ["editor"]);
  });
}

test("a hidden Devin chat doesn't read every 1.5 seconds, and one on the screen does", async () => {
  world.shared["bots.agents"].editor = "devin";
  world.bots.editor = "working";
  chat.render(cx);
  await settled();
  const readings = countReadings();
  world.shared["bots.view"] = "board";
  tick();
  await settled();
  assert.deepEqual(readings, []);
  world.shared["bots.view"] = "chat";
  tick();
  await settled();
  assert.deepEqual(readings, ["editor"]);
});

test("a reading that ends late doesn't take a newer message off the screen", async () => {
  await missOne();
  world.shared["bots.view"] = "chat";
  const place = chat.withMessages.bind(chat);
  let release;
  chat.withMessages = async (...given) => {
    const items = await place(...given);
    chat.withMessages = place;
    await new Promise((resolve) => (release = resolve));
    return items;
  };
  chat.render(cx);
  await until(() => release, "the late reading begins");
  record("last");
  await fileChanges();
  await until(() => shown().includes("last"), "the newer reading ends");
  release();
  await settled();
  assert.deepEqual(shown(), ["first", "missed", "last"]);
});

test("with the board in front, sent messages are recognized, the next one goes and none goes twice", async () => {
  world.shared["bots.view"] = "board";
  chat.enqueue("editor", "one", null);
  chat.enqueue("editor", "two", null);
  tick();
  await until(() => waiting()[0]?.[1] === "sent", "the first goes");
  record("one");
  await fileChanges();
  await until(() => waiting().length === 1, "the first is recognized");
  tick();
  await until(() => waiting()[0]?.[1] === "sent", "the second goes");
  tick();
  record("two");
  await fileChanges();
  await until(() => waiting().length === 0, "the second is recognized");
  tick();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(sent(), ["one", "two"]);
});

test("a chat that fails to follow 20 times keeps the same number of watchers", async () => {
  const live = new Set();
  world.watchFolder = () => {
    let wake;
    const watch = new Promise((resolve) => (wake = resolve));
    watch.cancel = () => live.delete(watch);
    live.add(watch);
    changes.push(wake);
    return watch;
  };
  await fileChanges();
  const before = live.size;
  chat.followChange = async () => {
    throw new Error("database is locked");
  };
  for (let turn = 0; turn < 20; turn += 1) await fileChanges();
  assert.equal(live.size, before);
  assert.equal(chat.error, "database is locked");
});

test("a chat whose watcher fails to start 20 times says why, waits longer each time and follows again", async () => {
  const live = new Set();
  let isFailing = false;
  world.watchFolder = () => {
    if (isFailing) return Object.assign(Promise.reject(new Error("no watches left")), { cancel() {} });
    let wake;
    const watch = new Promise((resolve) => (wake = resolve));
    watch.cancel = () => live.delete(watch);
    live.add(watch);
    changes.push(wake);
    return watch;
  };
  await fileChanges();
  const before = live.size;
  isFailing = true;
  changes.splice(0).forEach((wake) => wake([transcript()]));
  const times = [];
  for (let turn = 0; turn < 20; turn += 1) {
    await until(() => sleeps.length === 1, "the chat waits to try again");
    assert.equal(chat.error, "no watches left");
    const [{ time, resolve }] = sleeps.splice(0);
    times.push(time);
    isFailing = turn < 19;
    resolve();
  }
  assert.deepEqual(times.slice(0, 6), [2000, 4000, 8000, 16000, 30000, 30000]);
  await until(() => changes.length > 0, "the chat follows the files again");
  record("after the failures");
  await fileChanges();
  await until(() => shown().includes("after the failures"), "the chat reads again");
  assert.equal(live.size, before);
  assert.equal(chat.error, null);
});

test("a watcher of the chat of another bot that fails says nothing in this one", async () => {
  let fail;
  world.watchFolder = () => Object.assign(new Promise((_resolve, reject) => (fail = reject)), { cancel() {} });
  changes.splice(0).forEach((wake) => wake([transcript()]));
  await until(() => fail, "the chat follows the files");
  const old = fail;
  world.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  chat.open("scout", cx);
  old(new Error("no watches left"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(chat.error, null);
});
