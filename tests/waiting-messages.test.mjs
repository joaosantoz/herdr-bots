import "./support/register.mjs";
import { registerHooks } from "node:module";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const run = context.parentURL?.match(/\?run=\d+$/)?.[0];
    return run && found.url.includes("/mods/bots/") ? { ...found, url: `${found.url}${run}` } : found;
  },
});
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    const run = work(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {}, after() {} },
};
const realNow = Date.now;
const folder = (bot) => `${world.home}/botz/${bot}`;
const transcript = (bot) => `${world.home}/.claude/projects/${folder(bot).replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const saved = () => Object.values(world.shared["bots.outgoing"] ?? {})[0]?.queues ?? {};
const savedStates = (bot = "editor") => (saved()[bot] ?? []).map(({ text, state }) => [text, state]);
const later = (milliseconds) => (Date.now = () => realNow() + milliseconds);
const idle = { ...cx, spawn() {} };
let runs = 0;
let records = 0;

function record(text, { bot = "editor", time = Date.now() } = {}) {
  records += 1;
  appendFileSync(`${transcript(bot)}/s.jsonl`, `${JSON.stringify({ type: "user", uuid: `record-${records}`, timestamp: new Date(time).toISOString(), message: { content: text } })}\n`);
}

function makeBot(bot) {
  mkdirSync(folder(bot), { recursive: true });
  mkdirSync(transcript(bot), { recursive: true });
}

async function openHerdr() {
  runs += 1;
  world.shared = JSON.parse(JSON.stringify(world.shared));
  world.shared["bots.held"] = {};
  const load = (name) => import(`../mods/bots/${name}.js?run=${runs}`);
  const [{ BotsChat }, { Questions }, { readBot }, outgoing, { shownState }] = await Promise.all(["chat", "questions", "team", "outgoing", "direct-messages"].map(load));
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = "editor";
  const settle = async () => {
    while (pending.length) await pending.shift();
  };
  return {
    chat,
    outgoing,
    settle,
    states: (bot = "editor") => chat.outgoingOf(bot).map(({ text, state }) => [text, state]),
    shown: (text) => {
      const message = chat.outgoingOf("editor").find((candidate) => candidate.text === text);
      return { message, row: chat.pending(readBot("editor"), message), state: shownState("editor", chat.outgoingOf("editor"), message) };
    },
    async write(text, bot = "editor") {
      const message = chat.enqueue(bot, text, null);
      for (let turn = 0; turn < 12000 && !message.folder; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.ok(message.folder);
    },
    async tick(times = 4) {
      for (const _time of Array(times).keys()) {
        chat.checkArrivals(cx);
        chat.deliverWaiting(cx);
        await settle();
      }
    },
  };
}

async function closeWhileSending(text) {
  const app = await openHerdr();
  await app.write(text);
  let frozen;
  world.onHc = ([name]) => {
    if (name === "send") frozen = structuredClone(world.shared);
  };
  await app.tick(1);
  world.onHc = null;
  assert.equal(Object.values(frozen["bots.outgoing"])[0].queues.editor.at(-1).state, "sending");
  world.shared = frozen;
  world.hc = [];
}

beforeEach(() => {
  Date.now = realNow;
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  ["editor", "other"].forEach(makeBot);
  Object.assign(world, { shared: { "bots.agents": { editor: "claude", other: "claude" } }, bots: { editor: "idle", other: "idle" }, hc: [], onHc: null, failedHc: null, paint: null, notified: [], props: { botsRoot: "~/botz" } });
});
after(() => {
  Date.now = realNow;
  rmSync(world.home, { recursive: true, force: true });
});

test("messages that waited when Herdr closed go once, in order, when it opens", async () => {
  world.bots.editor = "starting";
  const before = await openHerdr();
  await before.write("first");
  await before.write("second");
  await before.tick();
  assert.deepEqual(sent(), []);
  const app = await openHerdr();
  assert.deepEqual(app.states(), [["first", "waiting"], ["second", "waiting"]]);
  world.bots.editor = "idle";
  await app.tick();
  assert.deepEqual(sent(), ["first", "second"]);
  await (await openHerdr()).tick();
  assert.deepEqual(sent(), ["first", "second"]);
});

test("two lists open at the same time send each message once", async () => {
  world.bots.editor = "starting";
  await (await openHerdr()).write("first");
  const app = await openHerdr();
  const { BotsChat } = await import(`../mods/bots/chat.js?run=${runs}`);
  const { Questions } = await import(`../mods/bots/questions.js?run=${runs}`);
  const second = new BotsChat();
  second.init(cx, new Questions());
  world.bots.editor = "idle";
  app.chat.deliverWaiting(cx);
  second.deliverWaiting(cx);
  await app.settle();
  assert.deepEqual(sent(), ["first"]);
});

test("a message is saved as going out before it leaves, and as waiting while the app looks at the terminal", async () => {
  const app = await openHerdr();
  await app.write("first");
  const seen = [];
  world.paint = () => {
    app.outgoing.saveOutgoing();
    seen.push(["look", ...savedStates()[0]]);
    return { stdout: `${"─".repeat(60)}\n❯\n${"─".repeat(60)}` };
  };
  world.onHc = ([name]) => name === "send" && seen.push(["send", ...savedStates()[0]]);
  await app.tick(1);
  assert.deepEqual([seen[0], seen.at(-1)], [["look", "first", "waiting"], ["send", "first", "sending"]]);
});

test("a message that was going out and is in the conversation leaves the line, and the next one goes", async () => {
  await closeWhileSending("first");
  record("first");
  const app = await openHerdr();
  assert.deepEqual(app.states(), [["first", "checking"]]);
  await app.write("second");
  await app.tick();
  assert.deepEqual(sent(), ["second"]);
  assert.deepEqual(app.states(), [["second", "sent"]]);
  assert.deepEqual(world.notified, []);
});

test("a message that was going out and isn't in the conversation asks after 90 seconds, and is never sent by itself", async () => {
  await closeWhileSending("first");
  const app = await openHerdr();
  await app.write("second");
  later(85_000);
  await app.tick();
  assert.deepEqual(app.states(), [["first", "checking"], ["second", "waiting"]]);
  assert.ok(texts(app.shown("first").row).includes("Checking if it arrived before Herdr closed"));
  assert.ok(!find(app.shown("first").row, `retry-${app.shown("first").message.id}`));
  assert.equal(app.shown("first").state, "checking");
  later(95_000);
  await app.tick();
  assert.deepEqual([app.states(), sent()], [[["first", "failed"], ["second", "waiting"]], []]);
  assert.deepEqual(world.notified.map(({ title }) => title), ["Your message to editor may not have arrived"]);
  assert.ok(texts(app.shown("first").row).includes("May not have arrived"));
  assert.deepEqual((await openHerdr()).states(), [["first", "failed"], ["second", "waiting"]]);
  const { row, message } = app.shown("first");
  press(row, `retry-${message.id}`, cx);
  await app.tick();
  assert.deepEqual(sent(), ["first", "second"]);
});

test("removing the message in doubt keeps it out also after Herdr opens again", async () => {
  await closeWhileSending("first");
  const app = await openHerdr();
  later(95_000);
  await app.tick();
  const { row, message } = app.shown("first");
  press(row, `remove-${message.id}`, cx);
  assert.deepEqual((await openHerdr()).states(), []);
});

test("a message that arrives late, while the app checks, leaves the line", async () => {
  await closeWhileSending("first");
  const app = await openHerdr();
  await app.tick();
  record("first", { time: realNow() + 53_000 });
  later(95_000);
  await app.tick();
  assert.deepEqual([app.states(), sent(), world.notified], [[], [], []]);
});

test("only the same text counts as arrived", async () => {
  for (const other of ["abcfirst message", "first message, please", "first"]) {
    Date.now = realNow;
    world.shared["bots.outgoing"] = {};
    world.notified = [];
    await closeWhileSending("first message");
    record(other);
    const app = await openHerdr();
    later(95_000);
    await app.tick();
    assert.deepEqual(app.states(), [["first message", "failed"]], other);
  }
});

test("a record from before the message was sent doesn't count", async () => {
  record("first", { time: realNow() - 60_000 });
  await closeWhileSending("first");
  const app = await openHerdr();
  later(95_000);
  await app.tick();
  assert.deepEqual(app.states(), [["first", "failed"]]);
});

test("one record confirms one message only, also when it comes after both were sent and Herdr opens again", async () => {
  world.bots.editor = "working";
  const before = await openHerdr();
  await before.write("ok");
  await before.tick(1);
  await closeWhileSending("ok");
  assert.deepEqual(savedStates(), [["ok", "sent"], ["ok", "sending"]]);
  record("ok");
  const app = await openHerdr();
  await app.tick();
  assert.deepEqual(app.states(), [["ok", "checking"]]);
  await app.chat.load("editor", cx);
  const again = await openHerdr();
  later(95_000);
  await again.tick();
  assert.deepEqual([again.states(), sent()], [[["ok", "failed"]], []]);
});

test("a message that was sent before Herdr closed isn't shown for ever when the conversation never has it", async () => {
  const before = await openHerdr();
  await before.write("first");
  await before.tick(1);
  const app = await openHerdr();
  await app.tick();
  assert.deepEqual(app.states(), [["first", "sent"]]);
  later(95_000);
  await app.tick();
  assert.deepEqual([app.states(), saved()], [[], {}]);
});

test("a message sent in this run stays until the conversation has it", async () => {
  const app = await openHerdr();
  await new Promise((resolve) => setTimeout(resolve, 2));
  await app.write("first");
  await app.tick(1);
  later(95_000);
  await app.tick();
  assert.deepEqual(app.states(), [["first", "sent"]]);
});

function replaceBot() {
  renameSync(folder("editor"), `${world.home}/old-editor`);
  makeBot("editor");
}

test("the line of a deleted bot never goes to a new one with the same name", async () => {
  world.bots.editor = "starting";
  await (await openHerdr()).write("secret");
  replaceBot();
  world.bots.editor = "idle";
  const app = await openHerdr();
  await app.tick();
  assert.deepEqual([sent(), app.states(), saved()], [[], [], {}]);
  await app.write("hello");
  await app.tick();
  assert.deepEqual(sent(), ["hello"]);
});

test("a failed message of a deleted bot isn't offered in the new one", async () => {
  const before = await openHerdr();
  world.failedHc = "send";
  await before.write("secret");
  await before.tick(1);
  world.failedHc = null;
  replaceBot();
  const app = await openHerdr();
  await app.chat.load("editor", cx);
  assert.deepEqual(app.states(), []);
});

test("the line of a bot that is gone is erased from the file, and the others stay", async () => {
  Object.assign(world.bots, { editor: "starting", other: "starting" });
  const app = await openHerdr();
  await app.write("secret");
  await app.write("hello", "other");
  app.outgoing.forgetMissingQueues(["other"]);
  assert.deepEqual([savedStates(), savedStates("other")], [[], [["hello", "waiting"]]]);
});

test("a message whose bot wasn't identified before Herdr closed asks instead of going out", async () => {
  world.bots.editor = "starting";
  const before = await openHerdr();
  before.chat.enqueue("editor", "first", null);
  world.shared = structuredClone(world.shared);
  world.bots.editor = "idle";
  const app = await openHerdr();
  await app.tick();
  assert.deepEqual([app.states(), sent()], [[["first", "failed"]], []]);
});

test("a command that was going out asks, because the conversation may not have it", async () => {
  await closeWhileSending("/compact");
  const app = await openHerdr();
  later(95_000);
  await app.tick();
  assert.deepEqual([app.states(), sent()], [[["/compact", "failed"]], []]);
});

async function abandoned(until) {
  const app = await openHerdr();
  await app.write("first");
  await app.write("next");
  const never = new Promise(() => {});
  world.paint = until === "look" ? () => never : null;
  world.onHc = ([name]) => (name === "send" ? never : null);
  app.chat.deliverWaiting({ ...cx, spawn: (work) => void work(cx) });
  for (let turn = 0; turn < 12000 && until === "send" && !sent().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 50));
  Object.assign(world, { paint: null, onHc: null });
  const { BotsChat } = await import(`../mods/bots/chat.js?run=${runs}`);
  const { Questions } = await import(`../mods/bots/questions.js?run=${runs}`);
  app.chat = new BotsChat();
  app.chat.init(cx, new Questions());
  const tick = async (times = 4) => {
    for (const _time of Array(times).keys()) {
      app.chat.checkArrivals(cx);
      app.chat.deliverWaiting(cx);
      await app.settle();
    }
  };
  const states = () => app.chat.outgoingOf("editor").map(({ text, state }) => [text, state]);
  await tick();
  assert.deepEqual(states(), [["first", "sending"], ["next", "waiting"]]);
  world.shared["bots.held"] = {};
  return { tick, states };
}

test("a window that closes while the app looks at the terminal leaves the message to the next window", async () => {
  const { tick } = await abandoned("look");
  await tick();
  assert.deepEqual(sent(), ["first", "next"]);
});

test("a window that closes during a send leaves a doubt, not a line that is stuck", async () => {
  const { tick, states } = await abandoned("send");
  await tick();
  assert.deepEqual([states(), sent()], [[["first", "checking"], ["next", "waiting"]], ["first"]]);
  later(95_000);
  await tick();
  assert.deepEqual([states(), sent()], [[["first", "failed"], ["next", "waiting"]], ["first"]]);
});

test("a send that wakes up after another window took the message doesn't send it again", async () => {
  const app = await openHerdr();
  await app.write("first");
  let look;
  world.paint = () => new Promise((resolve) => (look = resolve));
  app.chat.deliverWaiting(cx);
  for (let turn = 0; turn < 12000 && !look; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  const slow = pending.splice(0);
  world.paint = null;
  world.shared["bots.held"] = {};
  await app.tick();
  look({ stdout: `${"─".repeat(60)}\n❯\n${"─".repeat(60)}` });
  await Promise.all(slow);
  assert.deepEqual([sent(), app.states(), world.notified], [["first"], [["first", "sent"]], []]);
});

test("Try again is saved at once", async () => {
  const app = await openHerdr();
  world.failedHc = "send";
  await app.write("first");
  await app.tick(1);
  world.failedHc = null;
  assert.deepEqual(savedStates(), [["first", "failed"]]);
  const { row, message } = app.shown("first");
  press(row, `retry-${message.id}`, cx);
  assert.deepEqual(savedStates(), [["first", "waiting"]]);
});

test("a message that arrived leaves the file also when its conversation isn't open", async () => {
  const app = await openHerdr();
  await app.write("private", "other");
  await app.tick(1);
  record("private", { bot: "other" });
  later(31_000);
  await app.tick(1);
  assert.deepEqual(saved(), {});
});

test("a record that was used never confirms an old failed message, also days later", async () => {
  const app = await openHerdr();
  await app.write("ok");
  await app.tick(1);
  world.failedHc = "send";
  await app.write("ok");
  await app.tick(1);
  world.failedHc = null;
  record("ok");
  await app.chat.load("editor", cx);
  assert.deepEqual(app.states(), [["ok", "failed"]]);
  later(25 * 60 * 60 * 1000);
  const { withoutArrived } = await import(`../mods/bots/arrivals.js?run=${runs}`);
  const { readTranscript } = await import(`../mods/bots/transcript.js?run=${runs}`);
  const { readBot } = await import(`../mods/bots/team.js?run=${runs}`);
  record("from the phone");
  assert.deepEqual(withoutArrived("bot:editor", [{ text: "from the phone", sentAt: Date.now() }], await readTranscript(readBot("editor"), 400)), []);
  await app.chat.load("editor", cx);
  assert.deepEqual(app.states(), [["ok", "failed"]]);
});

test("the list erases the line of a bot whose folder is gone", async () => {
  world.bots.other = "starting";
  const app = await openHerdr();
  await app.write("secret", "other");
  const { BotsList } = await import(`../mods/bots/list.js?run=${runs}`);
  const list = new BotsList();
  list.init(idle);
  rmSync(folder("other"), { recursive: true });
  await list.load(cx);
  assert.deepEqual(saved(), {});
});

async function asleepDuringSend(text) {
  const app = await openHerdr();
  await app.write(text);
  await app.write("next");
  let end;
  world.onHc = ([name]) => (name === "send" ? new Promise((resolve) => (end = resolve)) : null);
  app.chat.deliverWaiting(cx);
  for (let turn = 0; turn < 12000 && !end; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  const slow = pending.splice(0);
  world.onHc = null;
  later(600_000);
  world.shared["bots.held"] = {};
  await app.tick();
  const finish = async () => {
    end();
    await Promise.all(slow);
  };
  return { app, finish };
}

test("a Mac that slept during a send doesn't offer Try again while the send can still arrive", async () => {
  const { app, finish } = await asleepDuringSend("first");
  assert.deepEqual([app.states(), world.notified], [[["first", "checking"], ["next", "waiting"]], []]);
  later(650_000);
  await app.tick();
  assert.deepEqual(app.states()[0], ["first", "checking"]);
  await finish();
  assert.deepEqual([app.states()[0], savedStates()[0]], [["first", "sent"], ["first", "sent"]]);
  await app.tick();
  assert.deepEqual([sent(), world.notified], [["first", "next"], []]);
});

test("a command whose send ends after the Mac slept leaves the line", async () => {
  const { app, finish } = await asleepDuringSend("/compact");
  await finish();
  await app.tick();
  assert.deepEqual([app.states(), sent()], [[["next", "sent"]], ["/compact", "next"]]);
});

test("a send that ends after its message was removed doesn't bring it back", async () => {
  const { app, finish } = await asleepDuringSend("first");
  later(700_000);
  await app.tick();
  const { row, message } = app.shown("first");
  press(row, `remove-${message.id}`, cx);
  await finish();
  assert.equal(message.state, "removed");
  assert.deepEqual(app.states(), [["next", "waiting"]]);
});

async function stoppedAtLook(app, text) {
  await app.write(text);
  let look;
  world.paint = () => new Promise((resolve) => (look = resolve));
  app.chat.deliverWaiting(cx);
  for (let turn = 0; turn < 12000 && !look; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  const slow = pending.splice(0);
  world.paint = null;
  return async () => {
    look({ stdout: `${"─".repeat(60)}\n❯\n${"─".repeat(60)}` });
    await Promise.all(slow);
  };
}

test("the mod that loads again while the app looks at the terminal sends the message only once", async () => {
  const before = await openHerdr();
  await before.write("zero");
  await before.tick(1);
  const goOn = await stoppedAtLook(before, "first");
  record("zero");
  const held = world.shared["bots.held"];
  const app = await openHerdr();
  world.shared["bots.held"] = held;
  await app.chat.load("editor", cx);
  await goOn();
  assert.deepEqual(sent(), ["zero"]);
  await app.tick();
  assert.deepEqual([sent(), app.states(), world.notified], [["zero", "first"], [["first", "sent"]], []]);
});

test("a bot deleted while the app looks at its terminal doesn't receive the message", async () => {
  const app = await openHerdr();
  const goOn = await stoppedAtLook(app, "secret");
  app.outgoing.forgetMissingQueues(["other"]);
  await goOn();
  assert.deepEqual([sent(), app.states(), saved(), world.notified, world.shared["bots.held"]], [[], [], {}, [], {}]);
});

test("a message that the conversation has before its send ends still counts as sent", async () => {
  const app = await openHerdr();
  await app.write("first");
  const [message] = app.chat.outgoingOf("editor");
  world.onHc = async ([name]) => {
    if (name !== "send") return;
    record("first");
    await app.chat.load("editor", cx);
  };
  await app.tick(1);
  assert.deepEqual([app.states(), message.state], [[], "sent"]);
});
