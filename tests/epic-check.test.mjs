import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { keepConversation } = await import("./support/conversations.mjs");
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
beforeEach(keepConversation);
after(() => rmSync(world.home, { recursive: true, force: true }));

const { readCheck, checkedFolder, isChecking } = await import(base + "task-check.js");
const git = (...options) => execFileSync("git", options, { stdio: "pipe" });
const repository = () => {
  const path = `${readFileSync ? world.home : ""}/repo`;
  mkdirSync(`${path}/app`, { recursive: true });
  git("init", "-q", path);
  appendFileSync(`${path}/app/file`, "main");
  git("-C", path, "add", ".");
  git("-C", path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  return execFileSync("realpath", [path], { encoding: "utf8" }).trim();
};
async function ready(command, folder) {
  await t.createTask({ title: "Fix it", details: "x", bot: "writer", check_command: command, check_folder: folder });
  await t.startTask(1, "todo");
}

const plan = "PLAN\nBOT: writer\nTASK: Write\nDETAILS: x\nEND";
async function toFinal() {
  const { loadProfiles } = await import(base + "profiles.js");
  await loadProfiles();
  await t.createTask({ title: "Epic", details: "", bot: "planner", is_epic: true, check_command: `touch ${world.home}/ran`, check_folder: world.home });
  await d.delegateTask(1);
  await answer("planner", plan);
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await answer("writer", "Text.\nRESULT: done");
  await courier.advance();
  await courier.advance();
}
test("a correction plan comes before the check, and the final result runs it", async () => {
  await toFinal();
  await answer("planner", `${plan}\nRESULT: not finished`);
  assert.ok((await task(1)).plan, await note(1));
  assert.throws(() => readFileSync(`${world.home}/ran`));
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await answer("writer", "Fixed.\nRESULT: done");
  await courier.advance();
  await courier.advance();
  await answer("planner", "All good.\nRESULT: done");
  assert.equal((await task(1)).state, "done", await note(1));
  readFileSync(`${world.home}/ran`);
});
test("after a discarded correction plan the user can still resume with the results", async () => {
  await toFinal();
  await answer("planner", `${plan}\nRESULT: not finished`);
  await t.stopTask(1);
  await courier.advance();
  const card = await task(1);
  console.log(
    "AFTER",
    card.state,
    card.run_state,
    card.purpose,
    actionsFor(card, readBot("planner"))
      .map((a) => a.label)
      .join("/"),
  );
  assert.ok(actionsFor(card, readBot("planner")).some((action) => action.id === "start"));
});
test("the final result of an epic also goes back to the lead when the check fails", async () => {
  const { loadProfiles } = await import(base + "profiles.js");
  await loadProfiles();
  await t.createTask({ title: "Epic", details: "", bot: "planner", is_epic: true, check_command: "echo BROKEN; false", check_folder: world.home });
  await d.delegateTask(1);
  await answer("planner", plan);
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await answer("writer", "Text.\nRESULT: done");
  await courier.advance();
  await courier.advance();
  await answer("planner", "All good.\nRESULT: done");
  await courier.advance();
  const back = await task(1);
  assert.equal(back.purpose, "final");
  assert.match(sent().at(-1), /BROKEN/);
  assert.match(sent().at(-1), /Text\./);
});
