import "./support/register.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const { appHome, world } = await import("./support/herdr.mjs");
const { find, press, texts } = await import("./support/gpui.mjs");
const { isBatteryLow, KeepAwake } = await import("../mods/bots/keep-awake.js");
const { BotsList } = await import("../mods/bots/list.js");
const { Preferences } = await import("../mods/bots/preferences.js");
const { RoomCourier } = await import("../mods/bots/courier.js");
const rooms = await import("../mods/bots/rooms.js");
const { query } = await import("../mods/bots/database.js");
const tasks = await import("../mods/bots/tasks.js");
const { pauseAll } = await import("../mods/bots/pause.js");

const power = `${world.home}/power`;
const programs = fileURLToPath(new URL("support/programs", import.meta.url));
const usual = process.env.PATH;
const realNow = Date.now;
const cx = { notify() {}, spawn: (work) => work(cx), timer: { every() {} } };
const report = (source, level) => `Now drawing from '${source}'\n -InternalBattery-0 (id=1)\t${level}%; discharging; 1:00 remaining present: true\n`;
const setBattery = (source, level) => writeFileSync(`${power}/battery`, report(source, level));
let waiting;
let awake;

const lines = () => (existsSync(`${power}/awake`) ? readFileSync(`${power}/awake`, "utf8").trim().split("\n") : []);

async function asked(count) {
  for (let turn = 0; turn < 6000 && lines().length < count; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return lines();
}

const pass = (seconds) => {
  const now = Date.now() + seconds * 1000;
  Date.now = () => now;
};

const setPhone = (enabled) => {
  mkdirSync(`${appHome()}/bots-phone`, { recursive: true });
  writeFileSync(`${appHome()}/bots-phone/config.json`, JSON.stringify({ enabled }));
};

const line = () => texts(new Preferences().render(cx)).find((text) => text.startsWith("While a bot works"));

beforeEach(() => {
  Date.now = realNow;
  [power, appHome(), `${world.home}/botz`].forEach((path) => rmSync(path, { recursive: true, force: true }));
  [power, `${world.home}/botz`].forEach((path) => mkdirSync(path, { recursive: true }));
  setBattery("AC Power", 90);
  process.env.POWER = power;
  process.env.PATH = `${programs}:${usual}`;
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude" } }, bots: { ana: "idle", bia: "idle" }, hc: [], onHc: null });
  waiting = [];
  awake = new KeepAwake();
  awake.init(cx, () => ({ bots: ["ana", "bia"], waiting }));
});

test("with nothing to do the Mac can sleep", async () => {
  await awake.follow();
  assert.deepEqual(await asked(0), []);
  assert.match(line(), /Nothing needs it now, so it can sleep\.$/);
});

test("a working bot holds the Mac for a minute, tied to Herdr, and the settings say so", async () => {
  world.bots.ana = "working";
  await awake.follow();
  assert.deepEqual(await asked(1), [`-i -t 60 -w ${process.pid}`]);
  assert.match(line(), /Keeping it awake now\.$/);
});

test("it asks again before the minute ends, and not sooner", async () => {
  world.bots.ana = "working";
  await awake.follow();
  pass(25);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
  pass(6);
  await awake.follow();
  assert.equal((await asked(2)).length, 2);
});

test("when the work ends it doesn't ask again", async () => {
  world.bots.ana = "working";
  await awake.follow();
  world.bots.ana = "done";
  pass(31);
  await awake.follow();
  assert.match(line(), /Keeping it awake now/);
  pass(30);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
  assert.match(line(), /it can sleep/);
});

test("the phone page holds the Mac while it is on", async () => {
  setPhone(true);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
  setPhone(false);
  pass(61);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
});

for (const [status, holds] of [["idle", true], ["done", true], ["starting", true], ["offline", false], ["blocked", false]]) {
  test(`work that waits for a bot that is ${status} ${holds ? "holds" : "doesn't hold"} the Mac`, async () => {
    waiting = ["bia"];
    world.bots.bia = status;
    await awake.follow();
    assert.equal((await asked(holds ? 1 : 0)).length, holds ? 1 : 0);
  });
}

test("the messages of the rooms that wait are the ones that count, and none while everything is paused", async () => {
  await rooms.createRoom("team", ["ana", "bia"]);
  const courier = new RoomCourier();
  courier.init(cx);
  assert.deepEqual(courier.waitingBots, []);
  await rooms.postMessage("team", "", "hi", 0, ["bia"]);
  await courier.nextDeliveries();
  assert.deepEqual(courier.waitingBots, ["bia"]);
  await pauseAll();
  await courier.nextDeliveries();
  assert.deepEqual(courier.waitingBots, []);
});

const waitForModel = (bot) => query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values (${bot}, 'claude', 'user', 'x', 'opus', '', 'Opus', 'waiting')`;

async function waitingBots() {
  const courier = new RoomCourier();
  courier.init(cx);
  await courier.nextDeliveries();
  return courier.waitingBots;
}

test("a change of model that waits doesn't hold the Mac", async () => {
  await waitForModel("ana");
  waiting = await waitingBots();
  await awake.follow();
  assert.deepEqual([waiting, await asked(0)], [[], []]);
});

test("a task or a room message behind a change of model still counts, unless it is held or everything is paused", async () => {
  await waitForModel("ana");
  await waitForModel("bia");
  await tasks.createTask({ title: "Write", details: "", bot: "ana" });
  await tasks.startTask(1, "todo");
  assert.deepEqual(await waitingBots(), ["ana"]);
  await rooms.createRoom("team", ["ana", "bia"]);
  await rooms.postMessage("team", "", "hi", 0, ["bia"]);
  assert.deepEqual(await waitingBots(), ["ana", "bia"]);
  await tasks.createTask({ title: "First", details: "", bot: "bia" });
  await query`insert into task_needs (task, needs) values (1, 2)`;
  assert.deepEqual(await waitingBots(), ["bia"]);
  await tasks.createTask({ title: "Second", details: "", bot: "ana" });
  await tasks.startTask(3, "todo");
  await query`update model_changes set state = 'restarting'`;
  assert.deepEqual(await waitingBots(), ["ana", "bia"]);
  await pauseAll();
  assert.deepEqual(await waitingBots(), []);
});

test("below 20% on battery it lets go and says why, and with power it holds again", async () => {
  world.bots.ana = "working";
  setBattery("Battery Power", 19);
  await awake.follow();
  assert.deepEqual(await asked(0), []);
  assert.match(line(), /The battery is below 20%, so it can sleep now\.$/);
  setBattery("AC Power", 19);
  pass(31);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
  assert.match(line(), /Keeping it awake now/);
});

test("only a battery in use can be low", () => {
  assert.equal(isBatteryLow(report("Battery Power", 19)), true);
  assert.equal(isBatteryLow(report("Battery Power", 20)), false);
  assert.equal(isBatteryLow(report("Battery Power", 100)), false);
  assert.equal(isBatteryLow(report("AC Power", 5)), false);
  assert.equal(isBatteryLow("Now drawing from 'AC Power'\n"), false);
  assert.equal(isBatteryLow(""), false);
});

test("the switch is on by default and off stops asking", async () => {
  world.bots.ana = "working";
  const view = new Preferences().render(cx);
  assert.ok(find(view, "awake-on"));
  press(view, "awake-off", cx);
  assert.equal(world.shared["bots.keepAwake"], false);
  await awake.follow();
  assert.deepEqual(await asked(0), []);
  assert.match(line(), /Closing the lid still sleeps\.$/);
});

test("turned off while it holds the Mac, the settings say that it ends within a minute", async () => {
  world.bots.ana = "working";
  await awake.follow();
  world.shared["bots.keepAwake"] = false;
  assert.match(line(), /It can sleep again within a minute\.$/);
  pass(61);
  await awake.follow();
  assert.match(line(), /Closing the lid still sleeps\.$/);
  assert.equal((await asked(1)).length, 1);
});

test("without caffeinate it says that it couldn't ask, and never that it holds the Mac", async () => {
  process.env.PATH = `${power}:/bin`;
  world.bots.ana = "working";
  await awake.follow();
  assert.match(line(), /macOS did not accept the request, so it can sleep\. Trying again\.$/);
});

test("a request that fails is tried again at the next check, and the last one still counts", async () => {
  world.bots.ana = "working";
  await awake.follow();
  await asked(1);
  pass(31);
  process.env.PATH = `${power}:/bin`;
  await awake.follow();
  assert.match(line(), /Keeping it awake now/);
  process.env.PATH = `${programs}:${usual}`;
  pass(5);
  await awake.follow();
  assert.equal((await asked(2)).length, 2);
});

test("when the clock goes back it asks again", async () => {
  world.bots.ana = "working";
  await awake.follow();
  await asked(1);
  pass(-3600);
  assert.doesNotMatch(line(), /Keeping it awake now/);
  await awake.follow();
  assert.equal((await asked(2)).length, 2);
  setBattery("Battery Power", 10);
  pass(31);
  await awake.follow();
  setBattery("AC Power", 10);
  pass(-3600);
  await awake.follow();
  assert.equal((await asked(3)).length, 3);
});

test("what an earlier run left doesn't delay the first request", async () => {
  world.bots.ana = "working";
  world.shared["bots.awake"] = { until: Date.now() + 58000, problem: null };
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
});

test("on low battery the minute that was asked still counts, and the battery is read every 30 s", async () => {
  world.bots.ana = "working";
  await awake.follow();
  await asked(1);
  pass(31);
  setBattery("Battery Power", 10);
  await awake.follow();
  assert.match(line(), /Keeping it awake now/);
  pass(28);
  setBattery("AC Power", 10);
  await awake.follow();
  assert.equal((await asked(1)).length, 1);
  pass(3);
  await awake.follow();
  assert.equal((await asked(2)).length, 2);
});

test("two lists share the minute after each one asked once", async () => {
  world.bots.ana = "working";
  const second = new KeepAwake();
  second.init(cx, () => ({ bots: ["ana"], waiting: [] }));
  for (const list of [awake, second]) await list.follow();
  await asked(2);
  pass(31);
  for (const list of [awake, second, awake, second]) await list.follow();
  assert.equal((await asked(3)).length, 3);
});

test("the list of bots checks it every 5 seconds, one check at a time", async () => {
  const timers = [];
  const runs = [];
  const listCx = { notify() {}, spawn: () => {}, timer: { every: (time, work) => timers.push([time, work]), after() {} } };
  const list = new BotsList();
  list.init(listCx);
  list.names = ["ana"];
  list.courier.waitingBots = ["bia"];
  assert.deepEqual(list.awake.read(), { bots: ["ana"], waiting: ["bia"] });
  world.bots.ana = "working";
  const own = timers.filter(([time]) => time === 5000).map(([, work]) => work);
  const tick = () => own.forEach((work) => work({ ...listCx, spawn: (work) => runs.push(work(listCx)) }));
  tick();
  tick();
  await Promise.all(runs);
  assert.equal((await asked(1)).length, 1);
  pass(31);
  tick();
  await Promise.all(runs);
  assert.equal((await asked(2)).length, 2);
});
