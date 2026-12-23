import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, appendFileSync, statSync, existsSync } from "node:fs";
const { world } = await import("herdr");
const b = "../mods/bots/";
const { query } = await import(b + "database.js");
const d = await import(b + "delegations.js");
const t = await import(b + "tasks.js");
const { readPlan } = await import(b + "plan.js");
const { gather } = await import(b + "waiting.js");
const { folderName } = await import(b + "create.js");
const { saveTemplate } = await import(b + "templates.js");
const { UsageReader } = await import(b + "usage.js");
const { SearchResults } = await import(b + "search-results.js");
const { AgentPicker } = await import(b + "agent-picker.js");
const project = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["editor", "reviewer", "tester", "my-bot", "my_bot"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(project(bot), { recursive: true });
  }
  Object.assign(world, {
    shared: { "bots.agents": { editor: "claude", reviewer: "claude", tester: "claude" } },
    bots: { editor: "idle", reviewer: "idle", tester: "idle" },
    props: { botsRoot: "~/botz" },
    beforeExec: null,
    afterExec: null,
  });
  await query`insert into bot_profiles (bot, reports_to) values ('reviewer','editor'),('tester','editor')`;
});
after(() => rmSync(world.home, { recursive: true, force: true }));
const plan = "PLAN\nBOT: reviewer\nTASK: A\nDETAILS: a\nBOT: tester\nTASK: B\nDETAILS: b\nEND";
const last = async (task) => (await query`select id, bot, state from task_runs where task = ${String(task)} order by id desc limit 1`)[0];
const answer = async (task, reply) => {
  const run = await last(task);
  await t.claimRun(run);
  await t.markSent(run.id);
  await t.finishRun(run.id, reply);
  await d.settleDelegations();
};
async function begin() {
  await t.createTask({ title: "T", details: "", bot: "editor" });
  await d.delegateTask(1);
  const run = (await t.readOpenRuns())[0];
  await t.claimRun(run);
  await t.markSent(run.id);
  await d.receivePlan({ ...run, state: "sent" }, plan);
  const [task] = await t.readTasks();
  await d.approvePlan(task, task.plan);
  await d.settleDelegations();
}
const final = async () => {
  const run = (await t.readOpenRuns()).find((r) => r.purpose === "final");
  return run && (await d.instructionsFor(run)).join("\n");
};
test("sending a subtask back holds the final step and uses the new answer", async () => {
  await begin();
  await answer(2, "WRONG");
  await answer(3, "good");
  assert.match(await final(), /WRONG/);
  assert.equal(await t.startTask(2, "done", "redo"), true);
  await d.settleDelegations();
  assert.equal(await final(), undefined);
  assert.equal((await last(1)).state, "planned");
  await d.settleDelegations();
  assert.equal((await last(1)).state, "planned");
  await answer(2, "RIGHT");
  const text = await final();
  assert.match(text, /RIGHT/);
  assert.doesNotMatch(text, /WRONG/);
  assert.equal((await last(1)).state, "waiting");
  await answer(1, "all");
  assert.equal((await t.readTask(1)).state, "done");
  assert.equal((await t.readOpenRuns()).length, 0);
});
test("stopping the final step and starting again keeps the results, even after sending back", async () => {
  await begin();
  await answer(2, "one");
  await answer(3, "two");
  await t.stopTask(1);
  await d.settleDelegations();
  assert.equal((await t.readTask(1)).state, "todo");
  await t.startTask(1, "todo");
  await d.settleDelegations();
  assert.match(await final(), /one[\s\S]*two/);
  await t.startTask(3, "done", "x");
  await d.settleDelegations();
  assert.equal((await last(1)).state, "planned");
  await d.settleDelegations();
  assert.equal((await last(1)).state, "planned");
  await answer(3, "three");
  assert.match(await final(), /three/);
  const run = await last(1);
  await t.claimRun(run);
  await t.markSent(run.id);
  await t.failRun(run.id, "x");
  await t.moveTask(1, "doing", "todo");
  await t.startTask(1, "todo");
  assert.match(await final(), /three/);
  await answer(1, "end");
  await t.startTask(1, "done", "again");
  assert.equal(await final(), undefined);
});
test("a plain task and a stopped plan start without results", async () => {
  await t.createTask({ title: "P", details: "", bot: "editor" });
  await t.startTask(1, "todo");
  await t.stopTask(1);
  await t.startTask(1, "todo");
  assert.equal((await t.readOpenRuns())[0].purpose, null);
  await t.createTask({ title: "Q", details: "", bot: "editor" });
  await d.delegateTask(2);
  await t.stopTask(2);
  await t.startTask(2, "todo");
  assert.equal((await t.readOpenRuns()).find((r) => r.id === 4).purpose, null);
});
test("a needed result can't be deleted", async () => {
  await begin();
  await answer(2, "one");
  await assert.rejects(t.deleteTask(2), /still needs/);
  await t.stopTask(3);
  await d.settleDelegations();
  await t.deleteTask(3);
  await d.settleDelegations();
  assert.match(await final(), /one/);
  await assert.rejects(t.deleteTask(2), /still needs/);
  await answer(1, "end");
  await t.deleteTask(2);
  await t.deleteTask(1);
});
test("plans: blank lines, invisible characters", () => {
  const read = (x) => readPlan(x, "editor", ["reviewer", "tester"]);
  assert.equal(read("PLAN\n\nBOT: reviewer\n\nTASK: a\n\nDETAILS: d\n\nmore\nEND").subtasks[0].details, "d\n\nmore");
  assert.equal(read("PLAN\nBOT: reviewer\nTASK: a\u200b\u202e\u{e0041}\nDETAILS: d\u2066\nEND").subtasks[0].title, "a");
  assert.equal(read("PLAN\nBOT: reviewer\n\nTASK: a\nEND").subtasks.length, 0);
  assert.equal(read("PLAN\nBOT: reviewer\nTASK: a\nDETAILS: x\nEND\nPLAN\nBOT: tester\nTASK: b\nDETAILS: y\nEND").subtasks.length, 2);
});
test("one failure counts once", async () => {
  await begin();
  const run = await last(2);
  await t.claimRun(run);
  await t.markSent(run.id);
  await t.failRun(run.id, "x");
  const items = gather([], await t.readTasks(), []);
  assert.deepEqual(
    items.map((i) => i.id),
    ["task-2"],
  );
});
test("long template names and texts", async () => {
  const name = folderName("Assistente de pesquisa de dados para vendas");
  assert.equal(folderName(name), name);
  assert.equal(folderName("--a b--"), "a-b");
  await assert.rejects(
    saveTemplate("x", {
      instructions: "",
      agent: "claude",
      choice: { model: "", effort: "", label: "" },
      profile: { role: null, description: "a".repeat(4001) },
    }),
    /longer than 4000/,
  );
  assert.equal(existsSync(`${world.home}/botz/.templates/x`), false);
});
test("usage: own files only, no write when nothing changed", async () => {
  const line = (bot, id, n) =>
    `${JSON.stringify({ type: "assistant", cwd: `${world.home}/botz/${bot}`, timestamp: new Date().toISOString(), requestId: id, message: { id, model: "m", usage: { input_tokens: n, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })}\n`;
  writeFileSync(`${project("my-bot")}/s.jsonl`, `{"type":"user","message":{"content":"x \\"cwd\\":\\"/y\\""}}\n` + line("my-bot", "a", 5));
  const reader = new UsageReader();
  reader.names = ["my-bot", "my_bot"];
  await reader.read();
  assert.deepEqual(await query`select bot, input from usage_responses`, [{ bot: "my-bot", input: 5 }]);
  const store = await import(b + "usage-store.js");
  const row = { id: "z", model: "m", time: null, input: 1, written: null, cached: 0, output: 2 };
  await store.saveResponses("devin", "editor", "p", [row]);
  await store.saveSource("editor", { path: "p", position: 7 });
  const db = `${world.home}/botz/bots.db`;
  const before = statSync(db).mtimeMs,
    folder = statSync(`${world.home}/botz`).mtimeMs;
  await new Promise((r) => setTimeout(r, 30));
  await store.saveResponses("devin", "editor", "p", [row]);
  await store.saveSource("editor", { path: "p", position: 7 });
  await reader.read();
  assert.equal(statSync(db).mtimeMs, before);
  assert.equal(statSync(`${world.home}/botz`).mtimeMs, folder);
  await store.saveResponses("devin", "editor", "p", [{ ...row, output: 9 }]);
  await store.saveSource("editor", { path: "p", position: 8 });
  assert.deepEqual(await query`select output from usage_responses where id = 'z'`, [{ output: 9 }]);
  assert.equal((await store.readSources("editor")).get("p").position, "8");
});
test("search refreshes and keeps what was opened", async () => {
  const jobs = [];
  const cx = { notify() {}, spawn: (f) => jobs.push(f(cx)), timer: { after: (ms, f) => ms < 1000 && f(cx) } };
  const wait = async () => {
    while (jobs.length) await jobs.shift();
  };
  const results = new SearchResults();
  await t.createTask({ title: "beacon one", details: "", bot: "editor" });
  results.follow("beacon", ["editor"], cx);
  await wait();
  assert.equal(results.error, null);
  assert.equal(results.groups.length, 1);
  results.opened.add("k");
  await t.createTask({ title: "beacon two", details: "", bot: "editor" });
  results.refresh(cx);
  results.refresh(cx);
  await wait();
  assert.equal(results.groups.length, 2);
  assert.equal(results.opened.has("k"), true);
  assert.equal(results.running, null);
  results.follow("", ["editor"], cx);
  assert.equal(results.groups.length, 0);
  results.refresh(cx);
  assert.equal(jobs.length, 0);
});
function interruptible() {
  const jobs = [];
  const timers = [];
  const cx = { notify() {}, spawn: (f) => jobs.push(f(cx)), timer: { after: (ms, run) => timers.push({ ms, run }) } };
  const fire = () => timers.splice(0).forEach(({ run }) => run(cx));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
  const held = [];
  world.beforeExec = (sql) => (sql.includes("regexp") && held.length < 2 ? new Promise((resolve) => held.push(resolve)) : undefined);
  return { cx, fire, settle, held };
}
test("a search that never answers doesn't stop the next one, and a late answer doesn't replace it", async () => {
  const { cx, fire, settle, held } = interruptible();
  await t.createTask({ title: "beacon one", details: "", bot: "editor" });
  await t.createTask({ title: "lantern two", details: "", bot: "editor" });
  const results = new SearchResults();
  results.follow("beacon", ["editor"], cx);
  fire();
  await settle();
  assert.equal(results.message(0), "Searching");
  results.follow("lantern", ["editor"], cx);
  fire();
  await settle();
  assert.deepEqual(results.groups.map((group) => group.name), ["lantern two"]);
  held.forEach((answer) => answer());
  await settle();
  assert.deepEqual(results.groups.map((group) => group.name), ["lantern two"]);
});
test("a search that never answers tries again by itself", async () => {
  const { cx, fire, settle } = interruptible();
  await t.createTask({ title: "beacon one", details: "", bot: "editor" });
  const results = new SearchResults();
  results.follow("beacon", ["editor"], cx);
  fire();
  await settle();
  assert.equal(results.message(0), "Searching");
  fire();
  await settle();
  assert.deepEqual(results.groups.map((group) => group.name), ["beacon one"]);
  assert.equal(results.message(1), null);
});
test("a search that never answered starts again when its text comes back to the field", async () => {
  const { cx, fire, settle } = interruptible();
  await t.createTask({ title: "beacon one", details: "", bot: "editor" });
  const results = new SearchResults();
  results.follow("beacon", ["editor"], cx);
  fire();
  await settle();
  results.follow("", ["editor"], cx);
  fire();
  results.follow("beacon", ["editor"], cx);
  fire();
  await settle();
  assert.deepEqual(results.groups.map((group) => group.name), ["beacon one"]);
});
test("the agent picker shows a failed check", () => {
  const picker = Object.assign(new AgentPicker(), {
    agents: [],
    agent: "claude",
    choice: { model: "", effort: "", label: "" },
    models: [],
    loading: false,
    error: "Couldn't check",
  });
  assert.equal(picker.problem(), "Couldn't check");
});
