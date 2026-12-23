import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { press, texts } = await import("gpui-kit");
const { default: Bots } = await import("../mods/bots/main.js");
const { Preferences } = await import("../mods/bots/preferences.js");
const { inboxButton } = await import("../mods/bots/views.js");

let timers;
let mod;
const host = { ...cx, spawn: (work) => cx.spawn(() => work(host)), timer: { every: (time, run) => timers.push([time, run]), after() {} } };

const tick = async () => {
  timers.filter(([time]) => time === 1500).forEach(([, run]) => run(cx));
  await settle();
};

async function open() {
  timers = [];
  mod = new Bots();
  mod.init({}, { ...host, spawn() {} });
  await tick();
}

const inboxCount = () => texts(inboxButton());

beforeEach(async () => {
  await prepare();
  Object.assign(world, { props: { botsRoot: "~/botz", part: "list" }, badges: [], osascript: async () => ({ code: 0, stdout: "", stderr: "" }) });
  world.shared["bots.selected"] = "planner";
});
after(cleanUp);

test("the Dock shows how many things wait, the same number as the Inbox, and nothing at zero", async () => {
  await open();
  assert.deepEqual(world.badges, [null]);
  world.bots.writer = "blocked";
  await tick();
  assert.deepEqual([world.badges, inboxCount()], [[null, "1"], ["1"]]);
  world.bots.reviewer = "blocked";
  await tick();
  assert.deepEqual([world.badges.at(-1), inboxCount()], ["2", ["2"]]);
  Object.assign(world.bots, { writer: "working", reviewer: "idle" });
  await tick();
  assert.deepEqual([world.badges, inboxCount()], [[null, "1", "2", null], []]);
});

test("the Dock is told only when the number changes, and again when the mod starts", async () => {
  world.bots.writer = "blocked";
  await open();
  await tick();
  await tick();
  assert.deepEqual(world.badges, ["1"]);
  await open();
  assert.deepEqual(world.badges, ["1", "1"]);
});

test("the number of the Inbox is saved only when it changes, and goes on with the alerts off", async () => {
  world.bots.writer = "blocked";
  world.shared["bots.alerts"] = false;
  const saved = [];
  world.shared = new Proxy(world.shared, { set: (target, key, value) => { if (key === "bots.inboxCount") saved.push(value); target[key] = value; return true; } });
  await open();
  await tick();
  assert.deepEqual([saved, inboxCount(), world.badges], [[1], ["1"], [null]]);
  world.bots.writer = "idle";
  await tick();
  await tick();
  assert.deepEqual([saved, inboxCount()], [[1, 0], []]);
});

test("turning the alerts off takes the number away, and turning them on brings it back", async () => {
  world.bots.writer = "blocked";
  await open();
  const preferences = new Preferences();
  preferences.init?.(cx);
  press(preferences.render(cx), "alerts-off", cx);
  await tick();
  assert.deepEqual(world.badges, ["1", null]);
  press(preferences.render(cx), "alerts-on", cx);
  await tick();
  assert.deepEqual(world.badges, ["1", null, "1"]);
});

test("leaving the layout takes the number away", async () => {
  world.bots.writer = "blocked";
  await open();
  await mod.close(cx);
  assert.deepEqual(world.badges, ["1", null]);
});
