import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { splitResult } = await import(base + "task-result.js");
const { readNotes } = await import(base + "team-notes.js");
const { readPlan, problemWithPlan } = await import(base + "plan.js");
const t = await import(base + "tasks.js");
const d = await import(base + "delegations.js");
const { RoomCourier } = await import(base + "courier.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { PlanDialog } = await import(base + "plan-dialog.js");
const { Board, actionsFor, noteFor } = await import(base + "board.js");
const { gather } = await import(base + "waiting.js");
const { readBot } = await import(base + "team.js");
const { searchMessages } = await import(base + "search.js");

const bots = ["planner", "writer", "reviewer"];
const pending = [];
const cx = {
  notify() {},
  spawn(task) {
    const run = task(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {} },
  stop_propagation() {},
};
const settle = async () => {
  while (pending.length) await pending.shift();
};
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (bot, type, text) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`,
  );
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const task = async (id) => (await t.readTasks()).find((candidate) => candidate.id === id);
const place = async (id) => {
  const card = await task(id);
  return t.columnOf(card, readBot(card.bot));
};
const note = async (id) => {
  const card = await task(id);
  return noteFor(card, readBot(card.bot));
};
const act = async (id, action) => {
  const card = await task(id);
  await actionsFor(card, readBot(card.bot))
    .find((candidate) => candidate.id === action)
    .press();
};
let courier;
const settleTime = () => courier.settled.forEach((_time, key) => courier.settled.set(key, Date.now() - 30000));
async function answer(bot, text) {
  await courier.advance();
  write(bot, "assistant", text);
  world.bots[bot] = "idle";
  await courier.advance();
  settleTime();
  await courier.advance();
}
async function begin(more = {}) {
  await t.createTask({ title: "Fix it", details: "the page", bot: "writer", ...more });
  await t.startTask(1, "todo");
}
beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  bots.forEach((bot) => {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  });
  const onHc = (args) => {
    if (args[0] !== "send") return;
    const bot = args[3].slice(2);
    world.bots[bot] = "working";
    write(bot, "user", args[4]);
  };
  Object.assign(world, {
    shared: { "bots.agents": Object.fromEntries(bots.map((bot) => [bot, "claude"])) },
    bots: Object.fromEntries(bots.map((bot) => [bot, "idle"])),
    hc: [],
    onHc,
    opened: [],
    closed: [],
    notified: [],
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz", overlay: "o" },
  });
  await query`insert into bot_profiles (bot, reports_to) values ('writer', 'planner'), ('reviewer', 'planner')`;
  courier = new RoomCourier();
  courier.init(cx);
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("an epic is marked, and a task that waits for another says for which", async () => {
  await t.createTask({ title: "Login", details: "", bot: "planner", is_epic: true });
  await t.createTask({ title: "API", details: "", bot: "writer" });
  await t.createTask({ title: "Review", details: "", bot: "reviewer" });
  assert.deepEqual([(await task(1)).is_epic, (await task(2)).is_epic, (await task(2)).epic], [true, false, null]);
  await query`insert into task_needs (task, needs) values (3, 2)`;
  await t.startTask(3, "todo");
  assert.deepEqual([await place(3), await note(3), (await task(3)).waits_for], ["todo", "Waits for API", [{ id: 2, title: "API", bot: "writer" }]]);
  assert.deepEqual(
    actionsFor(await task(3), readBot("reviewer")).map((action) => action.id),
    ["stop"],
  );
  await t.moveTask(2, "todo", "done");
  assert.deepEqual([await place(3), (await task(3)).waits_for], ["doing", []]);
  await t.deleteTask(2);
  await t.deleteTask(1);
  assert.deepEqual((await query`select (select count(*) from epics) as epics, (select count(*) from task_needs) as needs`)[0], { epics: 0, needs: 0 });
});
