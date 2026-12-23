import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { cleanUp, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { AgentDialog } = await import(base + "agent.js");
const { AgentChanges } = await import(base + "agent-changes.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomCourier } = await import(base + "courier.js");
const { BotsList } = await import(base + "list.js");
const { readBot } = await import(base + "team.js");

const sonnet = { model: "sonnet", effort: "", label: "Sonnet" };
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
const calls = (wanted) => world.hc.filter(([name]) => name === wanted);
let spawned;
let changes;
const cx = { notify() {}, spawn: (work) => spawned.push(work(cx)), timer: { every() {} } };

function openWindow() {
  const isOpen = { value: true };
  const view = { ...cx, spawn: (work) => isOpen.value && work(view) };
  const dialog = Object.assign(new AgentDialog(), { agent: "claude", agents: [{ key: "claude" }], choice: sonnet, changing: false });
  return { dialog, view };
}

async function ended() {
  while (spawned.length) await spawned.shift();
}

beforeEach(async () => {
  await prepare();
  mkdirSync(`${world.home}/botz/writer`, { recursive: true });
  spawned = [];
  Object.assign(world, {
    bots: { writer: "idle" },
    addresses: { writer: "t1" },
    closed: [],
    notified: [],
    props: { botsRoot: "~/botz", bot: "writer", overlay: "window" },
    knownAgents: ["claude", "devin"].map((key) => ({ key, installed: true, run: [key] })),
    answerHc: ([name]) => (name === "run" ? { stdout: JSON.stringify({ address: "t2" }) } : null),
    onHc([name, ...args]) {
      if (name === "run") setTimeout(() => (world.addresses.writer = "t2"), 600);
      if (name === "send") assert.equal(args[2], "t2");
    },
  });
  changes = new AgentChanges();
  changes.init();
});

afterEach(() => {
  Object.assign(world, { addresses: null, answerHc: null, onHc: null, knownAgents: [], props: { botsRoot: "~/botz" } });
  cleanUp();
});

test("the window only asks for the change, so closing it doesn't leave the bot off", async () => {
  const { dialog, view } = openWindow();
  dialog.change(view);
  await wait(300);
  assert.deepEqual([calls("kill").length, dialog.changing], [0, true]);
  changes.follow(cx);
  changes.follow(cx);
  assert.equal(spawned.length, 1);
  await ended();
  assert.deepEqual([calls("kill").length, calls("run").length, readBot("writer").address, world.shared["bots.changes"]], [1, 1, "t2", {}]);
  await wait(300);
  assert.deepEqual([dialog.changing, dialog.error, world.closed], [false, null, ["window"]]);
});

for (const [what, isOpen] of [["the open window", true], ["a notice, when the window was closed", false]]) {
  test(`a change that fails is told in ${what}`, async () => {
    world.answerHc = ([name]) => (name === "kill" ? { code: 1, stderr: "no answer" } : null);
    const { dialog, view } = openWindow();
    if (isOpen) dialog.change(view);
    if (!isOpen) world.shared["bots.changes"] = { writer: { id: "one", agent: "claude", choice: sonnet, state: "waiting" } };
    changes.follow(cx);
    await ended();
    await wait(300);
    assert.deepEqual([dialog.error ?? null, world.notified.map(({ title, body }) => [title, body])], isOpen ? ["no answer", []] : [null, [["Couldn't change writer", "no answer"]]]);
    assert.deepEqual(world.shared["bots.changes"], {});
  });
}

test("a second change of the same bot is refused while the first one runs", async () => {
  world.shared["bots.changes"] = { writer: { id: "one", state: "changing" } };
  const { dialog, view } = openWindow();
  dialog.change(view);
  await wait(50);
  assert.match(dialog.error, /already changing/);
  assert.equal(world.shared["bots.changes"].writer.id, "one");
});

test("a direct message sent during or right after a change waits, and reaches the new terminal once", async () => {
  const chat = new BotsChat();
  chat.init(cx, null);
  const { dialog, view } = openWindow();
  dialog.change(view);
  changes.follow(cx);
  chat.enqueue("writer", "Hello", null);
  while (calls("run").length === 0) await wait(10);
  await wait(100);
  chat.deliverWaiting(cx);
  assert.deepEqual([readBot("writer").address, calls("send").length, chat.outgoingOf("writer")[0].state], ["t1", 0, "waiting"]);
  await ended();
  chat.deliverWaiting(cx);
  chat.deliverWaiting(cx);
  await ended();
  assert.deepEqual(calls("send").map((args) => args.slice(3)), [["t2", "Hello"]]);
});

test("the messages for a new agent wait for its terminal", async () => {
  const courier = new RoomCourier();
  let tick;
  courier.init({ ...cx, timer: { every: (time, work) => time === 1000 && (tick = work) } });
  await ended();
  world.shared["bots.held"] = { writer: { id: "change", until: Date.now() + 5000 } };
  world.shared["bots.handoffs"] = { writer: { previous: "devin", fresh: true } };
  courier.running = true;
  tick(cx);
  assert.equal(courier.handing.size, 0);
  world.shared["bots.held"] = {};
  tick(cx);
  assert.equal(courier.handing.size, 1);
  await ended();
});

test("the list makes the change also when it isn't drawn", async () => {
  const timers = [];
  const list = new BotsList();
  list.init({ notify() {}, spawn() {}, timer: { every: (time, work) => timers.push([time, work]) } });
  const { dialog, view } = openWindow();
  dialog.change(view);
  timers.find(([time]) => time === 1500)[1](cx);
  await ended();
  assert.deepEqual([calls("kill").length, calls("run").length, readBot("writer").address], [1, 1, "t2"]);
});
