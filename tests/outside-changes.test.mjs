import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");
const { addNote, notesVersion } = await import(base + "team-notes.js");
const { OutsideChanges } = await import(base + "outside-changes.js");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    pending.push(work(cx));
  },
  timer: { every() {} },
};
const settle = async () => {
  while (pending.length) await pending.shift();
};
const moveFromOutside = () => query`
  update tasks set state = 'backlog' where id = 1;
  insert into task_changes (task, author_kind, author, field, previous, value) values (1, 'bot', 'planner', 'column', 'todo', 'backlog')`;

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz/writer`, { recursive: true });
  Object.assign(world, { shared: { "bots.agents": { writer: "claude" } }, bots: { writer: "idle" }, beforeExec: null, props: { botsRoot: "~/botz" } });
  await t.createTask({ title: "Fix it", details: "the page", bot: "writer" });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("what another program changes appears on the board, which reads the cards again only then", async () => {
  const outside = new OutsideChanges();
  outside.init(cx);
  const board = new Board();
  board.init(cx);
  board.width = 1200;
  const cards = async () => {
    await outside.follow();
    board.render(cx);
    await settle();
    return texts(find(board.render(cx), "cards-backlog"));
  };
  assert.deepEqual(await cards(), ["Nothing in the backlog"]);
  const before = t.tasksVersion();
  await outside.follow();
  await outside.follow();
  assert.equal(t.tasksVersion(), before);
  await moveFromOutside();
  assert.ok((await cards()).includes("Move to To do"));
});

test("what changed before the first question is not missed", async () => {
  const outside = new OutsideChanges();
  outside.init(cx);
  const before = t.tasksVersion();
  await moveFromOutside();
  await outside.follow();
  assert.notEqual(t.tasksVersion(), before);
});

test("a team note that another program removes or brings back is read again, and the board isn't", async () => {
  await addNote("One");
  const outside = new OutsideChanges();
  outside.init(cx);
  await outside.follow();
  const work = t.tasksVersion();
  for (const removed of ["strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 second')", "null"]) {
    const before = notesVersion();
    await outside.follow();
    assert.equal(notesVersion(), before);
    await query([`update team_notes set removed_at = ${removed}`]);
    await outside.follow();
    assert.notEqual(notesVersion(), before);
  }
  assert.equal(t.tasksVersion(), work);
});

test("the app asks for the last change every two seconds, once at a time, and again after an error", async () => {
  const timers = [];
  const outside = new OutsideChanges();
  outside.init({ ...cx, timer: { every: (time, work) => timers.push({ time, work }) } });
  assert.deepEqual(timers.map(({ time }) => time), [2000]);
  const tick = () => timers[0].work(cx);
  tick();
  tick();
  assert.equal(pending.length, 1);
  await settle();
  world.beforeExec = () => Promise.reject(new Error("locked"));
  tick();
  await assert.rejects(settle(), /locked/);
  world.beforeExec = null;
  tick();
  assert.equal(pending.length, 1);
  await settle();
});
