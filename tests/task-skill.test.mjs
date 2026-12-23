import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const b = "../mods/bots/";
const { query } = await import(b + "database.js");
const s = await import(b + "skills.js");
const t = await import(b + "tasks.js");
const d = await import(b + "delegations.js");
const { taskSteps } = await import(b + "task-courier.js");
const { TaskDialog } = await import(b + "task-dialog.js");
const { PlanDialog } = await import(b + "plan-dialog.js");
const { actionsFor, noteFor } = await import(b + "board.js");
const { gather } = await import(b + "waiting.js");
const { readBot } = await import(b + "team.js");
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
const header = (name, more = "description: Does things") => `---\nname: ${name}\n${more}\n---\nBody\n`;
const put = (folder, name, text = header(name)) => {
  mkdirSync(`${world.home}/${folder}/${name}`, { recursive: true });
  writeFileSync(`${world.home}/${folder}/${name}/SKILL.md`, text);
};
const names = async (bot) => (await s.readSkills(readBot(bot))).map((skill) => skill.name);
const setAgent = async (bot, agent) => {
  await query`insert or replace into bots (name, agent) values (${bot}, ${agent})`;
  world.shared["bots.agents"] = { ...world.shared["bots.agents"], [bot]: agent };
};
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const deliverNext = async () => {
  const run = (await t.readOpenRuns()).find((candidate) => candidate.state === "waiting");
  await taskSteps.deliver(run, readBot(run.bot));
  return run;
};
const task = async (id) => (await t.readTasks()).find((candidate) => candidate.id === id);
const plan = "PLAN\nBOT: reviewer\nTASK: A\nDETAILS: a\nBOT: tester\nTASK: B\nDETAILS: b\nEND";
async function planned(skill) {
  await t.createTask({ title: "T", details: "", bot: "editor", skill });
  await d.delegateTask(1);
  const run = await deliverNext();
  await d.receivePlan({ ...run, state: "sent" }, plan);
  return task(1);
}
beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["editor", "reviewer", "tester"]) mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
  Object.assign(world, {
    shared: {},
    bots: { editor: "idle", reviewer: "idle", tester: "idle" },
    hc: [],
    onHc: null,
    opened: [],
    closed: [],
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
  });
  await setAgent("editor", "claude");
  await setAgent("reviewer", "droid");
  await setAgent("tester", "devin");
  await query`insert into bot_profiles (bot, reports_to) values ('reviewer','editor'),('tester','editor')`;
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("no folders means no skills", async () => {
  for (const bot of ["editor", "reviewer", "tester"]) assert.deepEqual(await names(bot), []);
});
test("each agent sees only its own folders", async () => {
  put(".claude/skills", "c");
  put("botz/editor/.claude/skills", "c-own");
  put(".factory/skills", "f");
  put("botz/reviewer/.factory/skills", "f-own");
  put(".agents/skills", "shared");
  put(".config/devin/skills", "v");
  put("botz/tester/.devin/skills", "v-own");
  put("botz/tester/.agents/skills", "a-own");
  put("botz/reviewer/.agents/skills", "unconfirmed");
  put("botz/reviewer/.claude/skills", "other");
  assert.deepEqual(await names("editor"), ["c", "c-own"]);
  assert.deepEqual(await names("reviewer"), ["f", "f-own", "shared"]);
  assert.deepEqual(await names("tester"), ["a-own", "shared", "v", "v-own"]);
});
test("links work, and odd files are left out", async () => {
  put(".agents/skills", "real");
  mkdirSync(`${world.home}/.claude/skills`, { recursive: true });
  symlinkSync("../../.agents/skills/real", `${world.home}/.claude/skills/real`);
  symlinkSync("../../nowhere", `${world.home}/.claude/skills/broken`);
  symlinkSync(".", `${world.home}/.claude/skills/loop`);
  mkdirSync(`${world.home}/.claude/skills/folder/SKILL.md`, { recursive: true });
  mkdirSync(`${world.home}/.claude/skills/pipe`);
  execFileSync("mkfifo", [`${world.home}/.claude/skills/pipe/SKILL.md`]);
  put(".claude/skills", "huge", header("huge") + "x".repeat(2 ** 21));
  put(".claude/skills", ".trash");
  put(".claude/skills", "bad\nname", header("name"));
  put(".claude/skills", "$(touch x)");
  put(".claude/skills", "empty", "");
  assert.deepEqual(await names("editor"), ["real"]);
});
test("headers", () => {
  const read = (more, agent = "claude", name = "a") => s.parseSkill("a", `---\nname: ${name}\n${more}\n---\n`, agent)?.description ?? null;
  assert.equal(read("description: plain: with colon"), "plain: with colon");
  assert.equal(read('description: "quoted"'), "quoted");
  assert.equal(read("description: >-\n  two\n  lines\nother: x"), "two lines");
  assert.equal(read("description: ok\u202e\u200b\u0007"), "ok");
  assert.equal(read("description: " + "é".repeat(5000)).length, 200);
  for (const broken of ["description:", 'description: "open', "description: [x", "other: x", "description: x\nnot a field"])
    assert.equal(read(broken), null, broken);
  assert.equal(read("description: x", "claude", "b"), null);
  assert.equal(s.parseSkill("a", "---\nname: a\ndescription: x\n", "claude"), null);
  assert.equal(s.parseSkill("a", "\ufeff---\r\nname: a\r\ndescription: x\r\n---\r\n", "claude").description, "x");
  for (const agent of ["claude", "droid", "devin"]) assert.equal(read("description: x\ndisable-model-invocation: true", agent), null);
  assert.equal(read("description: x\ntriggers:\n  - user", "devin"), null);
  assert.equal(read("description: x\ntriggers:\n- user\n- model", "devin"), "x");
  assert.equal(read("description: x\ntriggers: [user]"), "x");
});
test("the message names the skill, and a task without one stays the same", async () => {
  put(".claude/skills", "rigor");
  await t.createTask({ title: "One", details: "Do it", bot: "editor", skill: "rigor" });
  await t.startTask(1, "todo");
  await deliverNext();
  assert.match(sent()[0], /^\[task #1\] One\n\n\(The user created this card\. The user started this attempt\.\)\n\nBefore anything else, load the skill "rigor" with your skill tool[^\n]*\n\nDo it\n\n\(Before you start, run [^\n]+\)\n\n\(You are editor/);
  await t.finishRun(1, "done");
  await t.createTask({ title: "Two", details: "Do it", bot: "editor", skill: "" });
  await t.startTask(2, "todo");
  await deliverNext();
  assert.match(sent()[1], /^\[task #2\] Two\n\n\(The user created this card\. The user started this attempt\.\)\n\nDo it\n\n\(Before you start, run [^\n]+\)\n\n\(You are editor/);
});
test("a skill that disappears after the start is not sent, and the user can choose", async () => {
  put(".claude/skills", "rigor");
  await t.createTask({ title: "One", details: "", bot: "editor", skill: "rigor" });
  await t.startTask(1, "todo");
  rmSync(`${world.home}/.claude`, { recursive: true });
  await deliverNext();
  assert.deepEqual(sent(), []);
  const failed = await task(1);
  const bot = readBot("editor");
  assert.equal(noteFor(failed, bot), "Claude Code can't find the skill rigor");
  assert.equal(actionsFor(failed, bot)[0].id, "choose-skill");
  assert.equal(t.columnOf(failed, bot), "attention");
  assert.equal(gather([bot], [failed], []).length, 1);
  await t.changeTask(1, { title: "One", details: "", bot: "editor", skill: "" });
  const fixed = await task(1);
  assert.equal(noteFor(fixed, bot), "Not sent: the skill rigor was not found");
  assert.equal(actionsFor(fixed, bot)[0].id, "start");
  await actionsFor(fixed, bot)[0].press();
  await deliverNext();
  assert.equal(sent().length, 1);
  assert.doesNotMatch(sent()[0], /rigor/);
});
test("changing the agent warns before the start, and the courier trusts the saved agent", async () => {
  put(".claude/skills", "rigor");
  await t.createTask({ title: "One", details: "", bot: "editor", skill: "rigor" });
  assert.equal((await task(1)).skill_problem, null);
  const version = t.tasksVersion();
  await setAgent("editor", "droid");
  assert.notEqual(t.tasksVersion(), version);
  const card = await task(1);
  assert.equal(noteFor(card, readBot("editor")), "Droid can't find the skill rigor");
  assert.deepEqual(
    actionsFor(card, readBot("editor")).map((action) => action.id),
    ["choose-skill", "move-backlog", "move-done"],
  );
  assert.equal(t.columnOf(card, readBot("editor")), "todo");
  world.shared["bots.agents"].editor = "claude";
  await t.startTask(1, "todo");
  await deliverNext();
  assert.deepEqual(sent(), []);
});
test("subtasks inherit the skill only where it exists, and keep an explicit choice", async () => {
  put(".claude/skills", "rigor");
  put(".factory/skills", "rigor");
  put(".config/devin/skills", "own");
  const card = await planned("rigor");
  assert.doesNotMatch(sent()[0], /rigor/);
  assert.deepEqual(
    card.plan.map((part) => part.skill),
    [null, null],
  );
  await d.savePlan(card, [
    { ...card.plan[0], skill: "" },
    { ...card.plan[1], skill: "own" },
  ]);
  assert.deepEqual(
    (await task(1)).plan.map((part) => part.skill),
    ["", "own"],
  );
  await assert.rejects(d.approvePlan(card, [{ ...card.plan[0], skill: "gone" }]), /Droid can't find the skill gone/);
  await d.approvePlan(card, card.plan);
  assert.deepEqual([(await task(2)).skill, (await task(3)).skill], ["rigor", ""]);
  await d.settleDelegations();
  for (const id of [2, 3]) {
    const [run] = await query`select id, bot from task_runs where task = ${String(id)}`;
    await t.claimRun(run);
    await t.finishRun(run.id, "ok");
  }
  await d.settleDelegations();
  await deliverNext();
  assert.match(sent().at(-1), /load the skill "rigor"/);
});
test("the task dialog", async () => {
  put(".claude/skills", "rigor");
  world.shared["bots.selected"] = "editor";
  world.props = { botsRoot: "~/botz", overlay: "o" };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  dialog.title.set_value("One");
  assert.equal(dialog.skill, "");
  press(dialog.render(), "skill-rigor", cx);
  assert.equal(dialog.ready(), true);
  press(dialog.render(), "bot-reviewer", cx);
  assert.equal(dialog.ready(), false);
  await settle();
  assert.equal(dialog.ready(), false);
  assert.ok(texts(dialog.render()).includes("Droid can't find the skill rigor. Choose another or None."));
  press(dialog.render(), "no-skill", cx);
  assert.equal(dialog.ready(), true);
  press(dialog.render(), "bot-editor", cx);
  await settle();
  press(dialog.render(), "skill-rigor", cx);
  dialog.save(cx);
  await settle();
  assert.equal((await t.readTask(1)).skill, "rigor");
  world.props.task = 1;
  const edit = new TaskDialog();
  edit.init(cx);
  await settle();
  assert.equal(edit.skill, "rigor");
  assert.equal(edit.ready(), true);
  await t.deleteTask(1);
  assert.equal((await query`select * from task_skills`).length, 0);
});
test("the plan dialog", async () => {
  put(".claude/skills", "rigor");
  put(".factory/skills", "rigor");
  const card = await planned("rigor");
  world.props = { botsRoot: "~/botz", overlay: "o", task: card };
  const dialog = new PlanDialog();
  dialog.init(cx);
  await settle();
  const first = () => find(dialog.render(), "subtask-0");
  assert.ok(find(first(), "skill-rigor"));
  assert.equal(find(find(dialog.render(), "subtask-1"), "skills"), null);
  press(first(), "no-skill", cx);
  dialog.finish(d.approvePlan, cx);
  await settle();
  assert.equal(dialog.error, null);
  assert.equal((await task(2)).skill, "");
});
test("a database from before opens and works", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(old, /task_skills/);
  execFileSync("sqlite3", [path, `${old}; insert into tasks (title, details, bot, state) values ('Old', '', 'editor', 'todo');`]);
  const card = await task(1);
  assert.deepEqual([card.title, card.skill, card.skill_problem], ["Old", "", null]);
  await t.startTask(1, "todo");
  await deliverNext();
  assert.doesNotMatch(sent()[0], /load the skill/);
});
