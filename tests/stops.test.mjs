import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { actionsFor, noteFor } = await import(base + "board.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomCourier } = await import(base + "courier.js");
const { boardFor } = await import(base + "phone-views.js");
const { Questions } = await import(base + "questions.js");
const { RoomChat } = await import(base + "room.js");
const { createRoom, postMessage, readRooms, stopRoom } = await import(base + "rooms.js");
const { ignoredStop, stopNotice } = await import(base + "stops.js");
const { createTask, readTasks, startTask, stopTask } = await import(base + "tasks.js");
const { interruptBot, readBot, selectRoom } = await import(base + "team.js");

const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const called = (name) => world.hc.filter(([command]) => command === name);
const notice = "writer didn't stop: it is still working";
let outcome;
let courier;
let everySecond;
let chat;

function write(type, text) {
  const content = type === "user" ? text : [{ type: "text", text }];
  appendFileSync(`${transcript()}/s.jsonl`, `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content } })}\n`);
}

function answer([command, ...args]) {
  if (command === "interrupt") {
    if (outcome === "stopped") world.bots.writer = "idle";
    return { stdout: JSON.stringify({ outcome, key: "esc" }) };
  }
  if (command === "send") {
    world.bots.writer = "working";
    write("user", args.at(-1));
  }
  return null;
}

beforeEach(async () => {
  await prepare();
  mkdirSync(transcript(), { recursive: true });
  outcome = "still_working";
  world.answerHc = answer;
  world.since = { writer: 1 };
  courier = new RoomCourier();
  courier.init({ ...cx, timer: { every: (time, work) => { if (time === 1000) everySecond = () => work(cx); } } });
  chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = "writer";
});

afterEach(() => {
  Object.assign(world, { answerHc: null, since: null });
  cleanUp();
});

const stop = () => interruptBot(readBot("writer"), () => ({ kind: "mine", text: "go" }));
const inChat = () => chat.stopNotices(readBot("writer"));

async function stopCard() {
  await createTask({ title: "Fix it", details: "the page", bot: "writer" });
  await startTask(1, "todo");
  await courier.advance();
  write("assistant", "I started");
  await stopTask(1);
  await courier.advance();
  return (await readTasks())[0];
}

async function stopInRoom() {
  await createRoom("team", ["writer", "planner"]);
  await readRooms();
  selectRoom("team");
  await postMessage("team", "", "Hello", 0, ["writer"]);
  await courier.advance();
  write("assistant", "I started");
  await stopRoom("team");
  await courier.advance();
}

for (const result of ["still_working", "unknown"]) {
  test(`the chat says that the bot goes on after a stop with the result ${result}, and sends no other key`, async () => {
    world.bots.writer = "working";
    outcome = result;
    await stop();
    const [drawn] = inChat();
    assert.ok(texts(drawn).includes(notice));
    assert.deepEqual([called("interrupt").length, called("keys").length, world.notified], [1, 0, []]);
    outcome = "stopped";
    press(find(drawn, "stop-again"), "stop-again", cx);
    await settle();
    assert.deepEqual([called("interrupt").length, inChat()], [2, []]);
  });
}

test("the notice shows Open terminal", async () => {
  world.bots.writer = "working";
  await stop();
  assert.ok(find(inChat()[0], "open-terminal"));
});

test("drawing a room asks Herdr nothing about its bots while no stop was ignored", async () => {
  await createRoom("team", ["writer", "planner"]);
  await readRooms();
  selectRoom("team");
  world.asked = [];
  assert.deepEqual(new RoomChat().stopNotices(), []);
  assert.deepEqual(world.asked.filter((question) => ["terminals", "agents"].includes(question)), []);
  world.asked = null;
});

test("a stop that works shows nothing new", async () => {
  world.bots.writer = "working";
  outcome = "stopped";
  await stop();
  assert.deepEqual([inChat(), world.shared["bots.stillWorking"]], [[], undefined]);
});

test("a bot that doesn't tell its state and is free has stopped", async () => {
  outcome = "unknown";
  await stop();
  assert.deepEqual(inChat(), []);
});

test("the notice goes away when the bot stops late, and doesn't come back with its next work", async () => {
  world.bots.writer = "working";
  await stop();
  world.bots.writer = "idle";
  assert.deepEqual(inChat(), []);
  everySecond();
  await settle();
  world.bots.writer = "working";
  assert.equal(ignoredStop(readBot("writer")), false);
});

test("a new work that began between two looks isn't taken for the one that was stopped", async () => {
  world.bots.writer = "working";
  await stop();
  world.since.writer = 2;
  assert.equal(ignoredStop(readBot("writer")), false);
});

test("a permission in the middle of the same work keeps the notice, until the bot stops", async () => {
  const change = async (status, since) => {
    world.bots.writer = status;
    world.since.writer = since;
    const before = inChat().length;
    everySecond();
    await settle();
    return [before, inChat().length];
  };
  world.bots.writer = "working";
  await stop();
  assert.deepEqual(await change("blocked", 2), [1, 1]);
  assert.deepEqual(await change("working", 3), [1, 1]);
  assert.deepEqual(await change("working", 4), [0, 0]);
  await stop();
  assert.deepEqual(await change("blocked", 5), [1, 1]);
  assert.deepEqual(await change("idle", 6), [0, 0]);
  assert.deepEqual(await change("working", 7), [0, 0]);
});

test("the card that was stopped says that its bot goes on, also on the phone, until it stops", async () => {
  const task = await stopCard();
  const bot = readBot("writer");
  assert.deepEqual([task.state, task.run_state, noteFor(task, bot)], ["todo", "stopped", notice]);
  assert.deepEqual(actionsFor(task, bot).slice(0, 2).map(({ label }) => label), ["Stop again", "Open terminal"]);
  assert.ok(boardFor([task]).columns.flatMap(({ cards }) => cards).some(({ note }) => note === notice));
  outcome = "stopped";
  await actionsFor(task, bot)[0].press();
  assert.equal(noteFor(task, readBot("writer")), null);
  assert.equal(actionsFor(task, readBot("writer"))[0].label, "Start");
});

test("another card of the same bot says nothing", async () => {
  const task = await stopCard();
  assert.equal(noteFor({ ...task, id: 2 }, readBot("writer")), null);
});

test("the room that was stopped says that the bot goes on, and another room says nothing", async () => {
  await createRoom("other", ["writer"]);
  await stopInRoom();
  const room = new RoomChat();
  const [drawn] = room.notices([], []);
  assert.ok(texts(drawn).includes(stopNotice("writer")));
  selectRoom("other");
  assert.deepEqual(room.notices([], []), []);
  selectRoom("team");
  outcome = "stopped";
  press(drawn, "stop-again-writer", cx);
  await settle();
  assert.deepEqual([called("interrupt").length, room.notices([], [])], [2, []]);
});
