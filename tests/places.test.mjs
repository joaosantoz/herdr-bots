import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const source = "../mods/bots/";
const rooms = await import(source + "rooms.js");
const { query } = await import(source + "database.js");
const { RoomCourier } = await import(source + "courier.js");
const { publishPlaces, worksIn } = await import(source + "places.js");
const { readBot } = await import(source + "team.js");
const { epicsRow } = await import(source + "epics-row.js");
const { selectRoom } = await import(source + "team.js");

const tasks = [];
const cx = {
  notify() {},
  spawn(task) {
    const run = task(cx);
    tasks.push(run);
    return run;
  },
  timer: { every() {} },
};
const settle = async () => {
  while (tasks.length) await tasks.shift();
};
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (bot, type, text, time = new Date()) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: time.toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`,
  );
const states = async () => Object.fromEntries((await query`select id, state from room_deliveries order by id`).map((row) => [row.id, row.state]));
const messages = () => query`select room, sender, text from room_messages order by id`;
const sends = () => world.hc.filter(([name]) => name === "send");
const interrupts = () => world.hc.filter(([name]) => name === "interrupt").map((args) => args.at(-1));
const arrive = (args) => {
  if (args[0] === "send") {
    const bot = args[3].slice(2);
    world.bots[bot] = "working";
    write(bot, "user", args[4]);
  }
};
let courier;

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["editor", "reviewer", "tester"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  }
  Object.assign(world, {
    shared: {},
    bots: { editor: "idle", reviewer: "idle", tester: "idle" },
    hc: [],
    onHc: arrive,
    notified: [],
    closed: [],
    opened: [],
    failedHc: null,
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
  });
  courier = new RoomCourier();
  courier.init(cx);
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.readRooms();
  selectRoom("one");
});
after(() => rmSync(world.home, { recursive: true, force: true }));

const working = (name, place) => worksIn(readBot(name), place);
const where = (name) => [working(name, "chat"), working(name, { room: "one" }), working(name, { room: "two" }), working(name, { card: 1 })];
const run = (bot, task, sentAt) => ({ kind: "task", bot, task, state: "sent", sent_at: sentAt });
const delivery = (bot, room, sentAt, state = "sent") => ({ kind: "room", bot, room, state, sent_at: sentAt });

test("a bot that works alone works only in its chat", () => {
  publishPlaces([]);
  world.bots.editor = "working";
  assert.deepEqual(where("editor"), [true, false, false, false]);
});

test("a bot that answers in a room works only in that room, until it stops", async () => {
  await rooms.createRoom("two", ["editor", "tester"]);
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await courier.advance();
  assert.deepEqual(where("editor"), [false, true, false, false]);
  world.bots.editor = "idle";
  assert.deepEqual(where("editor"), [false, false, false, false]);
});

test("a bot in a card works in the card and in its chat, and in no room", () => {
  world.bots.editor = "working";
  publishPlaces([run("editor", 1, "2026-01-01T10:00:00.000Z")]);
  assert.deepEqual(where("editor"), [true, false, false, true]);
});

test("with two places, what was sent last counts and what waits doesn't", () => {
  world.bots.editor = "working";
  publishPlaces([delivery("editor", "one", "2026-01-01T11:00:00.000Z"), run("editor", 1, "2026-01-01T10:00:00.000Z")]);
  assert.deepEqual(where("editor"), [false, true, false, false]);
  publishPlaces([run("editor", 1, "2026-01-01T12:00:00.000Z"), delivery("editor", "one", "2026-01-01T11:00:00.000Z"), delivery("editor", "two", null, "waiting")]);
  assert.deepEqual(where("editor"), [true, false, false, true]);
});

test("the places are written only when they change, and forget what is gone", () => {
  let writes = 0;
  world.shared = new Proxy({}, { set: (target, key, value) => { writes += Number(key === "bots.places"); target[key] = value; return true; } });
  const open = [delivery("editor", "one", "2026-01-01T11:00:00.000Z"), delivery("reviewer", "one", "2026-01-01T11:00:00.000Z")];
  publishPlaces(open);
  publishPlaces(open.toReversed());
  assert.equal(writes, 1);
  publishPlaces([]);
  assert.deepEqual(world.shared["bots.places"], {});
});

test("a failure to say where the bots work doesn't stop the delivery", async (context) => {
  context.mock.method(console, "error", () => {});
  world.shared = new Proxy(world.shared, { set: (target, key, value) => { if (key === "bots.places") throw new Error("forced"); target[key] = value; return true; } });
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await courier.advance();
  assert.equal(sends().length, 1);
  assert.deepEqual(Object.values(await states()), ["sent"]);
  assert.equal(console.error.mock.callCount() > 0, true);
});

test("after the app opens again, the place comes from the database", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  delete world.shared["bots.places"];
  courier = new RoomCourier();
  courier.init(cx);
  await courier.advance();
  assert.deepEqual(where("editor"), [false, true, false, false]);
});

test("the lead of an epic dances on the card of the epic it is running", () => {
  world.bots.editor = "working";
  const items = [{ epic: { id: 7, title: "Epic", parts: 0 }, lead: readBot("editor"), note: "", buttons: [] }];
  const isDancing = () => {
    const nodes = [];
    const walk = (element) => element?.node && (nodes.push(element.node), element.node.kids.forEach(walk));
    walk(epicsRow(items, null, () => {}, []));
    const avatar = nodes.find((node) => JSON.stringify(node.calls).includes("avatar-editor"));
    return JSON.stringify(avatar.kids.map((kid) => kid.node.calls)).includes("loop");
  };
  publishPlaces([run("editor", 7, "2026-01-01T10:00:00.000Z")]);
  assert.equal(isDancing(), true);
  publishPlaces([delivery("editor", "one", "2026-01-01T11:00:00.000Z")]);
  assert.equal(isDancing(), false);
});

test("a whole answer in a room writes the places twice: when it starts and when it ends", async () => {
  let writes = 0;
  world.shared = new Proxy(world.shared, { set: (target, key, value) => { writes += Number(key === "bots.places"); target[key] = value; return true; } });
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await courier.advance();
  await courier.advance();
  write("editor", "assistant", "hello");
  world.bots.editor = "done";
  await courier.advance();
  await courier.advance();
  assert.deepEqual(Object.values(await states()), ["answered"]);
  assert.equal(writes, 2);
});
