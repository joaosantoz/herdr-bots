import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { cleanUp, cx, prepare } from "./support/command.mjs";
import { keepConversation } from "./support/conversations.mjs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { AgentDialog } = await import(base + "agent.js");
const { reasonFor } = await import(base + "alerts.js");
const { noteFor } = await import(base + "board.js");
const { hold, release } = await import(base + "bot-lock.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomCourier } = await import(base + "courier.js");
const { canReceive, canWrite } = await import(base + "direct-messages.js");
const { boxIn, HiddenBoxes } = await import(base + "hidden-box.js");
const { Inbox } = await import(base + "inbox.js");
const { Questions } = await import(base + "questions.js");
const { ModelHistory } = await import(base + "model-history.js");
const { createRoom, postMessage, readDeliveries } = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");
const { hasStopped, hiddenNotice, isBusy, isFree, readBot } = await import(base + "team.js");
const { canSendTo } = await import(base + "unsent-text.js");
const { wayToContinue } = await import(base + "waits.js");
const { gather } = await import(base + "waiting.js");

const realNow = Date.now;
const saved = (name) => readFileSync(new URL(`./text-boxes/${name}.txt`, import.meta.url), "utf8");
const empty = saved("wide-empty");
const setup = saved("wide-setup");
const invented = ["Something new", ...Array(20).fill(""), "Enter to continue"].join("\n");
const looks = () => world.hc.filter(([name]) => name === "read").map((args) => args.at(-1));
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
let ahead;
let screens;
let hidden;
let failure;

async function pass(seconds) {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    const work = [];
    hidden.follow(Object.keys(world.shared["bots.agents"]).map(readBot), { spawn: (run) => work.push(run()) });
    await Promise.all(work);
  }
}

const statusOf = (name) => readBot(name).status;

beforeEach(async () => {
  await prepare();
  ahead = 0;
  failure = null;
  screens = { writer: empty, planner: empty };
  hidden = new HiddenBoxes();
  const begin = realNow();
  Date.now = () => begin + ahead;
  Object.assign(world, {
    shared: { ...world.shared, "bots.agents": { writer: "claude", planner: "claude" }, "bots.boxes": { writer: "t1", planner: "t2" } },
    bots: { writer: "idle", planner: "done" },
    addresses: { writer: "t1", planner: "t2" },
    hc: [],
    answerHc: ([name, ...options]) => (name === "read" ? (failure ?? { stdout: JSON.stringify({ text: screens[options.at(-1) === "t1" ? "writer" : "planner"] }) }) : null),
  });
});

afterEach(() => {
  Date.now = realNow;
  Object.assign(world, { answerHc: null, addresses: null, paint: null, onHc: null });
  cleanUp();
});

for (const [box, names] of Object.entries({
  shown: ["wide-empty", "wide-typed", "wide-bash", "wide-tall", "low-tall", "wide-top", "wide-middle", "low-top", "low-middle"],
  hidden: ["wide-config", "wide-setup", "wide-model", "wide-transcript", "wide-search"],
  unread: ["four-empty", "tiny-empty"],
})) {
  test(`the real screens of Claude Code are read as ${box}: ${names.join(", ")}`, () => {
    assert.deepEqual(names.map((name) => boxIn(saved(name))), names.map(() => box));
  });
}

test("a screen without anything says nothing about the box", () => {
  assert.equal(boxIn("\n".repeat(30)), "unread");
});

for (const [what, screen] of [["the screen of /auto-mode-setup", setup], ["a screen that the app doesn't know", invented]]) {
  test(`${what} makes a free bot need the user after two looks, and it leaves by itself`, async () => {
    screens = { writer: screen, planner: screen };
    await pass(2);
    assert.deepEqual([statusOf("writer"), statusOf("planner")], ["idle", "done"]);
    await pass(6);
    const { status, action, since, hidesBox } = readBot("writer");
    assert.deepEqual([status, action, hidesBox, statusOf("planner")], ["blocked", "A screen in its terminal waits for you", true, "blocked"]);
    await pass(20);
    assert.equal(readBot("writer").since, since);
    screens = { writer: empty, planner: empty };
    await pass(6);
    assert.deepEqual([statusOf("writer"), statusOf("planner")], ["idle", "done"]);
    assert.ok(world.hc.every(([name]) => name === "read"));
  });
}

test("a screen that was there in only one look is not a screen that waits", async () => {
  screens.writer = setup;
  await pass(1);
  screens.writer = empty;
  await pass(6);
  screens.writer = setup;
  world.bots.writer = "working";
  await pass(1);
  world.bots.writer = "idle";
  await pass(1);
  assert.equal(statusOf("writer"), "idle");
});

test("the two looks have to be one after the other", async () => {
  screens.writer = setup;
  await pass(1);
  screens.writer = empty;
  await pass(6);
  screens.writer = setup;
  const before = looks().filter((address) => address === "t1").length;
  for (let second = 0; second < 20 && looks().filter((address) => address === "t1").length === before; second += 1) await pass(1);
  assert.equal(statusOf("writer"), "idle");
});

test("a look that says nothing between two others starts the two looks again", async () => {
  screens.writer = setup;
  await pass(1);
  failure = { code: 1, stdout: "" };
  const count = () => looks().filter((address) => address === "t1").length;
  while (count() < 2 && ahead < 60000) await pass(1);
  failure = null;
  while (count() < 3 && ahead < 60000) await pass(1);
  assert.deepEqual([count(), statusOf("writer")], [3, "idle"]);
  while (count() < 4 && ahead < 60000) await pass(1);
  assert.equal(statusOf("writer"), "blocked");
});

test("a terminal that never showed a box the app knows is not marked, until it shows one", async () => {
  world.shared["bots.boxes"] = { planner: "t2", writer: "t0" };
  screens.writer = invented;
  await pass(60);
  assert.equal(statusOf("writer"), "idle");
  screens.writer = empty;
  await pass(16);
  screens.writer = invented;
  await pass(20);
  assert.equal(statusOf("writer"), "blocked");
});

test("with many screens open the other bots are still read, with one reading each second at most", async () => {
  const names = Array.from({ length: 12 }, (_bot, index) => `bot${index}`);
  const addressOf = (name) => `t-${name}`;
  Object.assign(world, { bots: Object.fromEntries(names.map((name) => [name, "idle"])), addresses: Object.fromEntries(names.map((name) => [name, addressOf(name)])) });
  world.shared["bots.agents"] = Object.fromEntries(names.map((name) => [name, "claude"]));
  world.shared["bots.boxes"] = world.addresses;
  const open = names.slice(0, 7);
  world.answerHc = ([name, ...options]) => (name === "read" ? { stdout: JSON.stringify({ text: open.includes(options.at(-1).slice(2)) ? setup : empty }) } : null);
  await pass(60);
  assert.deepEqual(names.filter((name) => statusOf(name) === "blocked"), open);
  world.hc = [];
  for (let second = 0; second < 60; second += 1) {
    const before = looks().length;
    await pass(1);
    assert.ok(looks().length - before <= 1);
  }
  names.slice(7).forEach((name) => assert.ok(looks().filter((address) => address === addressOf(name)).length >= 2, name));
  open.push("bot11");
  await pass(60);
  assert.equal(statusOf("bot11"), "blocked");
});

test("the app reads one screen each second also when it looks more often", async () => {
  const work = [];
  const follow = () => hidden.follow(["writer", "planner"].map(readBot), { spawn: (run) => work.push(run()) });
  follow();
  follow();
  await Promise.all(work);
  assert.equal(looks().length, 1);
  ahead += 1000;
  follow();
  await Promise.all(work);
  assert.equal(looks().length, 2);
});

test("a bot that only finished, or has text not sent, needs nobody", async () => {
  screens = { writer: saved("wide-typed"), planner: saved("wide-tall") };
  await pass(60);
  assert.deepEqual([statusOf("writer"), statusOf("planner")], ["idle", "done"]);
});

test("free bots are read in turns, one reading every 5 seconds for the whole team", async () => {
  await pass(3);
  world.hc = [];
  await pass(60);
  assert.equal(looks().length, 12);
  assert.equal(looks().filter((address) => address === "t1").length, 6);
});

test("a screen that opens later is found in the turns", async () => {
  await pass(5);
  screens.writer = setup;
  await pass(16);
  assert.equal(statusOf("writer"), "blocked");
});

for (const [what, answer] of [["fails", { code: 1, stdout: "" }], ["isn't understood", { stdout: "no" }], ["is empty", { stdout: "{}" }]]) {
  test(`a look that ${what} never marks a bot, nor takes a mark away`, async () => {
    failure = answer;
    await pass(30);
    assert.equal(statusOf("writer"), "idle");
    failure = null;
    screens.writer = setup;
    await pass(16);
    failure = answer;
    await pass(20);
    assert.equal(statusOf("writer"), "blocked");
  });
}

test("a bot that works, is of another agent, is held or has just received a message is not read", async () => {
  screens = { writer: setup, planner: setup };
  world.bots = { writer: "working", planner: "idle" };
  world.shared["bots.agents"].planner = "droid";
  await pass(20);
  world.bots = { writer: "idle", planner: "offline" };
  const turn = hold("writer");
  await pass(5);
  release(turn, 5000);
  await pass(4);
  assert.deepEqual(looks(), []);
  await pass(8);
  assert.equal(statusOf("writer"), "blocked");
});

test("a bot that starts to work while it is read is not marked", async () => {
  screens.writer = setup;
  await pass(3);
  world.onHc = ([name]) => {
    if (name === "read") world.bots.writer = "working";
  };
  await pass(3);
  world.bots.writer = "idle";
  assert.equal(statusOf("writer"), "idle");
});

test("a new terminal starts the two looks again", async () => {
  screens = { writer: setup, planner: setup };
  await pass(1);
  world.addresses.writer = "t9";
  const before = looks().length;
  for (let second = 0; second < 20 && !looks().slice(before).includes("t9"); second += 1) await pass(1);
  assert.ok(looks().slice(before).includes("t9"));
  assert.equal(statusOf("writer"), "idle");
});

test("the mark of a bot that changed to another agent doesn't count", () => {
  world.shared["bots.hidden"] = { writer: { address: "t1", since: Date.now() } };
  assert.equal(statusOf("writer"), "blocked");
  world.shared["bots.agents"].writer = "droid";
  assert.equal(statusOf("writer"), "idle");
});

for (const [what, change, expected] of [
  ["works again", () => (world.bots.writer = "working"), "working"],
  ["has a new terminal", () => (world.addresses.writer = "t9"), "idle"],
]) {
  test(`the mark ends when the bot ${what}`, async () => {
    screens.writer = setup;
    await pass(8);
    assert.equal(statusOf("writer"), "blocked");
    change();
    assert.equal(statusOf("writer"), expected);
    await pass(1);
    assert.equal(world.shared["bots.hidden"].writer, undefined);
  });
}

test("the bot counts as stopped, never as busy or free, and the chat keeps what the user writes", async () => {
  screens.writer = setup;
  await pass(8);
  const bot = readBot("writer");
  assert.deepEqual([hasStopped(bot), isBusy(bot), isFree(bot), canWrite(bot), canReceive(bot)], [true, false, false, true, false]);
});

test("the Inbox, the alert and the chat say that a screen waits, with only the terminal to open", async () => {
  screens.writer = setup;
  world.screen = () => setup;
  await pass(8);
  const [item] = gather([readBot("writer")], [], []);
  assert.deepEqual([item.kind, reasonFor(item)], ["question", "has a screen open in its terminal that waits for you"]);
  const inbox = new Inbox();
  inbox.init(cx, new Questions());
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  for (const shown of [inbox.questionItem(item, cx), chat.blockedNotice(readBot("writer"), chat.questions.follow(readBot("writer"), cx))]) {
    assert.deepEqual(texts(shown), ["writer has a screen open in its terminal that waits for you", "Open terminal"]);
  }
  world.screen = null;
});

const box = (screen) => ({ stdout: screen });
const conversation = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (type, text) => appendFileSync(`${conversation()}/s.jsonl`, `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`);

async function follow(courier, seconds) {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    const work = [];
    courier.followStarts({ spawn: (run) => work.push(run()) });
    await Promise.all(work);
    await courier.advance();
  }
}

async function openCourier() {
  mkdirSync(conversation(), { recursive: true });
  await keepConversation();
  world.paint = (address) => box(screens[address === "t1" ? "writer" : "planner"]);
  world.onHc = (args) => {
    if (args[0] !== "send") return;
    world.bots.writer = "working";
    write("user", args.at(-1));
  };
  const courier = new RoomCourier();
  courier.init(cx);
  return courier;
}

const works = {
  "a room message": async () => {
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
  },
  "a card": async () => {
    await tasks.createTask({ title: "Count", details: "", bot: "writer" });
    await tasks.startTask(1, "todo");
  },
};

for (const [what, begin] of Object.entries(works)) {
  test(`${what} waits while a screen is open, and goes once after it closes`, async () => {
    const courier = await openCourier();
    screens.writer = setup;
    await follow(courier, 10);
    assert.equal(statusOf("writer"), "blocked");
    await begin();
    await follow(courier, 20);
    assert.deepEqual(world.hc.filter(([name]) => ["send", "keys", "interrupt", "kill"].includes(name)), []);
    screens.writer = empty;
    await follow(courier, 20);
    assert.equal(sent().length, 1);
  });
}

test("a screen that waits never offers to send anyway, also when the app had just looked before a send", async () => {
  screens.writer = setup;
  world.paint = () => box(setup);
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.equal(wayToContinue("writer").label, "Continue anyway");
  world.shared["bots.hidden"] = { writer: { address: "t1", since: Date.now() } };
  assert.equal(wayToContinue("writer"), null);
});

test("a card says that its bot needs the user while a screen is open", async () => {
  screens.writer = setup;
  await works["a card"]();
  await pass(8);
  const [task] = await tasks.readTasks();
  assert.deepEqual([tasks.columnOf(task, readBot("writer")), noteFor(task, readBot("writer"))], ["attention", "writer needs you"]);
});

test("a change of model says that it waits for the screen", async () => {
  screens.writer = setup;
  await pass(8);
  const change = { id: 1, state: "waiting", agent: "claude", label: "Opus High", author_kind: "user", created_at: new Date().toISOString() };
  const shown = texts(new ModelHistory().waiting(change, readBot("writer")));
  assert.ok(shown.includes("writer has a screen open in its terminal that waits for you. The change waits until it closes."));
  assert.ok(shown.includes("Open terminal"));
});

test("an answer that was ready before the screen opened reaches the room", async () => {
  const courier = await openCourier();
  await works["a room message"]();
  await follow(courier, 4);
  assert.equal(sent().length, 1);
  write("assistant", "The answer");
  world.bots.writer = "idle";
  screens.writer = setup;
  world.shared["bots.hidden"] = { writer: { address: "t1", since: Date.now() } };
  await follow(courier, 3);
  assert.equal(statusOf("writer"), "blocked");
  assert.deepEqual(await readDeliveries("team"), []);
});

test("the result of a card that was ready before the screen opened is kept", async () => {
  const courier = await openCourier();
  await works["a card"]();
  await follow(courier, 4);
  write("assistant", "All good\n\nRESULT: done");
  world.bots.writer = "idle";
  screens.writer = setup;
  world.shared["bots.hidden"] = { writer: { address: "t1", since: Date.now() } };
  await follow(courier, 3);
  assert.equal((await tasks.readTasks())[0].state, "done");
});

test("a card without a result waits for the screen to close before its one reminder", async () => {
  const courier = await openCourier();
  await works["a card"]();
  await follow(courier, 4);
  write("assistant", "All good");
  world.bots.writer = "idle";
  screens.writer = setup;
  world.shared["bots.hidden"] = { writer: { address: "t1", since: Date.now() } };
  world.programs = [];
  await follow(courier, 30);
  assert.ok(!world.programs.some((given) => given.includes("attach")));
  world.programs = null;
  assert.deepEqual([sent().length, (await tasks.readTasks())[0].run_state], [1, "sent"]);
  screens.writer = empty;
  await follow(courier, 15);
  assert.equal(sent().length, 2);
});

test("an open screen counts as the end of the work, and doesn't make the app read the first AGENTS.md again", async () => {
  const courier = await openCourier();
  await follow(courier, 2);
  screens.writer = setup;
  await follow(courier, 16);
  const bot = readBot("writer");
  assert.deepEqual([bot.hidesBox, courier.readers.get("writer")], [true, "t1"]);
  const delivery = { kind: "room", id: 1 };
  assert.equal(courier.isSettling(delivery, bot), true);
  ahead += 600000;
  assert.equal(courier.isSettling(delivery, bot), false);
});

test("changing the agent doesn't say that a question is dropped when only a screen is open", async () => {
  screens.writer = setup;
  await pass(8);
  const dialog = Object.assign(new AgentDialog(), { agent: "claude", loading: true });
  assert.equal(dialog.message(readBot("writer"), null), "writer restarts and continues the same conversation.");
});

test("the notice of an open screen uses the name that the user gave to the bot", () => {
  world.shared["bots.names"] = { writer: "ana" };
  assert.equal(hiddenNotice("writer"), "ana has a screen open in its terminal that waits for you");
});
