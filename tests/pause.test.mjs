import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, prepare, refused, settle, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const r = await import(base + "rooms.js");
const { continueAll, isPaused, loadPause, pauseAll } = await import(base + "pause.js");
const { RoomCourier } = await import(base + "courier.js");
const { BotsList } = await import(base + "list.js");
const { noteFor } = await import(base + "board.js");
const { readBot } = await import(base + "team.js");

let courier;
beforeEach(async () => {
  await prepare();
  courier = new RoomCourier();
  courier.init(cx);
});
afterEach(settle);
after(cleanUp);

const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1).split("\n")[0]);
const states = async () => (await query`select state from task_runs union all select state from room_deliveries`).map(({ state }) => state);

async function begin() {
  await card();
  await t.startTask(1, "todo");
  await r.createRoom("site", ["reviewer", "planner"]);
  await r.postMessage("site", "", "@reviewer look", 0, ["reviewer"]);
}

test("with everything paused neither a task nor a room message is sent, and both are after", async () => {
  await pauseAll();
  await begin();
  await courier.advance();
  await courier.advance();
  assert.deepEqual([sent(), await states()], [[], ["waiting", "waiting"]]);
  assert.equal(courier.pending, false);
  const version = courier.version;
  await continueAll();
  assert.notEqual(`${r.roomsVersion()} ${t.tasksVersion()}`, version);
  await courier.advance();
  assert.deepEqual([sent().toSorted(), await states()], [["[room site #1]", "[task #1] Fix it"], ["sent", "sent"]]);
  await courier.advance();
  assert.equal(sent().length, 2);
});

test("a pause between reading the line and taking the task holds it", async () => {
  await begin();
  const next = await courier.nextDeliveries();
  assert.equal(next.length, 2);
  await pauseAll();
  await Promise.all(next.map((delivery) => courier.step(delivery)));
  assert.deepEqual([sent(), await states()], [[], ["waiting", "waiting"]]);
  await continueAll();
  await courier.advance();
  assert.equal(sent().length, 2);
});

test("a pause in the middle of a delivery neither loses nor repeats it", async () => {
  await begin();
  let pause;
  const paused = new Promise((resolve) => (pause = resolve));
  world.onHc = async ([name]) => {
    if (name === "send" && sent().length === 2) await pauseAll().then(pause);
    if (name === "send") await paused;
  };
  await courier.advance();
  world.onHc = null;
  assert.deepEqual([sent().length, await states()], [2, ["sent", "sent"]]);
  await courier.advance();
  await continueAll();
  await courier.advance();
  assert.equal(sent().length, 2);
});

test("what is in progress can end or stop while everything is paused", async () => {
  await begin();
  await courier.advance();
  await pauseAll();
  const open = (await Promise.all([t.readOpenRuns(), r.readOpenDeliveries()])).flat();
  assert.deepEqual(open.map(({ state }) => state), ["sent", "sent"]);
  await t.finishRun(1, "Done");
  assert.equal((await task(1)).state, "done");
  await card({ title: "Two" });
  await t.startTask(2, "todo");
  await t.stopTask(2);
  assert.equal((await task(2)).state, "todo");
});

test("the pause is still there after Herdr opens again", async () => {
  await pauseAll();
  world.shared = { "bots.agents": world.shared["bots.agents"] };
  assert.equal(isPaused(), false);
  await loadPause();
  assert.equal(isPaused(), true);
  world.shared = { "bots.agents": world.shared["bots.agents"] };
  await new BotsList().prepare();
  assert.equal(isPaused(), true);
  await query`delete from delivery_pauses`;
  await loadPause();
  assert.equal(isPaused(), false);
});

test("the list pauses and continues, and shows that everything is paused", async () => {
  const list = new BotsList();
  list.init({ ...cx, spawn() {} });
  const draw = () => list.render(cx);
  const said = () => texts(draw()).filter((text) => /paused/i.test(text));
  assert.deepEqual(said(), []);
  press(draw(), "pause-all", cx);
  await settle();
  assert.equal(isPaused(), true);
  assert.deepEqual(said(), ["Everything is paused. No new task or room message is sent."]);
  press(find(draw(), "paused"), "continue-all", cx);
  await settle();
  assert.deepEqual([isPaused(), said()], [false, []]);
});

test("a card that waits says that it is paused", async () => {
  await begin();
  await pauseAll();
  assert.equal(noteFor(await task(1), readBot("writer")), "Paused. It is sent when you continue");
  await continueAll();
  assert.equal(noteFor(await task(1), readBot("writer")), "Waiting for writer");
});

test("the command of a bot can't pause or continue", async () => {
  await pauseAll();
  for (const action of ["pause", "continue"])
    await refused(await as("planner", [action]), `A bot can't use ${action}. Only the user can do that, in the app. Nothing was changed.`, await total());
  assert.equal((await query`select * from delivery_pauses`).length, 1);
});
