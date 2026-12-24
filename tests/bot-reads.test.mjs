import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { announce, readTasks } = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");
const { Inbox } = await import(base + "inbox.js");
const { boardFor } = await import(base + "phone-views.js");
const { epicOverview } = await import(base + "epic-overview.js");
const { BotsList } = await import(base + "list.js");
const { botsNow, readBot } = await import(base + "team.js");
const { saveUserName } = await import(base + "calls.js");

const team = ["planner", "writer", "reviewer"];
const once = { terminals: 1, agents: 1 };

async function fill(count) {
  await query`
    with recursive numbers(id) as (select 1 union all select id + 1 from numbers where id < ${String(count)} + 0)
    insert into tasks (id, title, details, bot, state)
    select id, 'Card ' || id, '', case id % 3 when 0 then 'planner' when 1 then 'writer' else 'reviewer' end, case id % 4 when 0 then 'backlog' when 1 then 'todo' when 2 then 'doing' else 'done' end from numbers`;
  await query`insert into task_runs (task, bot, comment, state, reply, ended_at) select id, bot, '', iif(state = 'doing', 'failed', 'answered'), 'Finished', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') from tasks where state in ('doing', 'done')`;
  announce();
}

function asked(work) {
  world.asked = [];
  const result = work();
  const count = (name) => world.asked.filter((given) => given === name).length;
  const counts = { terminals: count("terminals"), agents: count("agents") };
  world.asked = null;
  return { counts, result };
}

async function countsWith(count, open) {
  await prepare();
  world.bots = Object.fromEntries(team.map((name) => [name, "idle"]));
  world.shared["bots.agents"] = Object.fromEntries(team.map((name) => [name, "claude"]));
  await fill(count);
  return asked(await open());
}

async function same(open, check) {
  const few = await countsWith(20, open);
  const many = await countsWith(400, open);
  check?.(many.result);
  assert.ok(many.counts.terminals > 0);
  assert.deepEqual(many.counts, few.counts);
  return many.counts;
}

async function openBoard() {
  const board = new Board();
  board.init(cx);
  board.width = 1200;
  board.follow(cx);
  await settle();
  return () => board.render(cx);
}

beforeEach(() => {
  world.asked = null;
});
after(cleanUp);

test("the board asks Herdr once in a drawing, whatever the number of cards and bots", async () => {
  assert.deepEqual(await same(openBoard, (drawn) => assert.ok(texts(drawn).includes("Card 400"))), once);
});

test("the epics of the board share the same reading", async () => {
  const counts = await same(async () => {
    await query`insert into epics (task) select id from tasks where id % 2 = 0`;
    return openBoard();
  });
  assert.deepEqual(counts, once);
});

test("the board of the phone doesn't read a bot for each card", async () => {
  await same(async () => {
    const tasks = await readTasks();
    return () => boardFor(tasks);
  });
});

test("the Inbox doesn't read a bot for each card", async () => {
  await same(async () => {
    const inbox = new Inbox();
    inbox.init({ ...cx, timer: { every() {}, after() {} } }, { entries: new Map(), follow() {} });
    world.shared["bots.finished"] = { from: "2020-01-01T00:00:00Z", seen: {} };
    inbox.waiting.follow(cx);
    await settle();
    return () => inbox.render(cx);
  });
});

test("an open epic reads each bot of its tasks once", async () => {
  await same(async () => {
    const tasks = await readTasks();
    const [epic] = tasks;
    const plan = tasks.map(({ bot, title }) => ({ bot, title, done_when: "" }));
    return () => epicOverview({ epic: { ...epic, plan }, texts: {}, tasks, buttons: [], subagents: [] });
  }, (drawn) => assert.ok(texts(drawn).includes("Card 400")));
});

test("the Inbox doesn't read a bot for each call to the user", async () => {
  await same(async () => {
    await query`insert into calls (bot, place, target, message, text, created_at) select bot, 'room', 'room-' || id, id, '@jovic, call ' || id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') from tasks where state = 'done'`;
    saveUserName("jovic");
    const inbox = new Inbox();
    inbox.init({ ...cx, timer: { every() {}, after() {} } }, { entries: new Map(), follow() {} });
    inbox.waiting.follow(cx);
    await settle();
    return () => {
      assert.ok(inbox.waiting.items().some((item) => item.kind === "call"));
      return inbox.render(cx);
    };
  });
});

function timersOf(list) {
  const timers = [];
  list.init({ ...cx, spawn() {}, timer: { every: (time, run) => timers.push({ time, run }), after() {} } });
  return timers;
}

for (const count of [2, 12]) {
  test(`a pass of the timer of the list asks Herdr once with ${count} bots`, async () => {
    await prepare();
    const names = Array.from({ length: count }, (_, index) => `bot-${index}`);
    world.bots = Object.fromEntries(names.map((name) => [name, "working"]));
    world.shared["bots.agents"] = Object.fromEntries(names.map((name) => [name, "claude"]));
    const list = new BotsList();
    const { run } = timersOf(list).find(({ time }) => time === 1500);
    Object.assign(list, { names, listed: true });
    Object.assign(list.waiting, { loaded: true, follow() {} });
    assert.deepEqual(asked(() => run({ ...cx, spawn() {} })).counts, once);
    world.bots["bot-0"] = "blocked";
    assert.deepEqual(asked(() => run({ ...cx, spawn() {} })).counts, once);
    assert.equal(world.shared["bots.inboxCount"], 1);
  });
}

test("the bots of now are the same that each question finds, in every state", async () => {
  await prepare();
  const states = ["idle", "done", "working", "blocked", "error", "offline"];
  world.bots = Object.fromEntries(states.map((state) => [state, state]));
  world.shared["bots.agents"] = Object.fromEntries(states.map((state) => [state, "claude"]));
  const botOf = botsNow();
  [...states, "nobody"].forEach((name) => assert.deepEqual(botOf(name), readBot(name)));
  world.bots.idle = "working";
  assert.equal(botsNow()("idle").status, "working");
});
