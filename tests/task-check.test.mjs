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
test("without a check nothing changes, and an empty command removes it", async () => {
  await ready("", "/tmp");
  assert.equal(await readCheck(1), null);
  await answer("writer", "Ok.\nRESULT: done");
  assert.deepEqual([(await task(1)).state, (await task(1)).reply], ["done", "Ok."]);
  assert.doesNotMatch(sent()[0], /runs a check/);
});
test("done only when the command passes, and the output goes to the next attempt", async () => {
  const folder = repository();
  await ready("test -f fixed && echo 'all good' || { printf '\\033[31mfixed is missing\\033[0m\\n'; exit 4; }", folder);
  await answer("writer", "Ready.\nRESULT: done");
  assert.match(sent()[0], /runs the check of this card/);
  assert.deepEqual([await place(1), world.notified.length], ["doing", 0]);
  assert.match(await note(1), /^The check failed, trying again \(1 of 3\)\. /);
  const [{ reply }] = await query`select reply from task_runs where id = 1`;
  assert.match(reply, /^Ready\.\n\nCheck: `test -f fixed/);
  assert.match(reply, /Ended with code 4\n\n[^]*fixed is missing\n```$/);
  assert.doesNotMatch(reply, /\u001b/);
  assert.equal(isChecking(1), false);
  appendFileSync(`${folder}/fixed`, "x");
  await answer("writer", "Now yes.\nRESULT: done");
  assert.match(sent()[1], /fixed is missing/);
  assert.match(sent()[1], /The check did not pass/);
  assert.equal(sent().length, 2);
  assert.equal((await task(1)).state, "done");
  assert.match((await t.readTask(1)).reply, /^Now yes\.\n\nCheck: [^]*Passed$/);
});
test("the check runs in the worktree the bot names, in the same subfolder, and nowhere else", async () => {
  const folder = repository();
  const worktree = `${folder}-fix`;
  git("-C", folder, "worktree", "add", "-q", worktree);
  appendFileSync(`${worktree}/app/only-here`, "x");
  await ready("test -f only-here", `${folder}/app`);
  await answer("writer", `Done.\nFOLDER: ${worktree}\nRESULT: done`);
  assert.equal((await task(1)).state, "done");
  assert.ok((await t.readTask(1)).reply.includes(`Folder: \`${worktree}/app\`\n\nPassed`));
  await t.startTask(1, "done", "again");
  await answer("writer", `Done.\nFOLDER: ${world.home}\nRESULT: done`);
  assert.match(await note(1), /^The check did not run: the bot worked in a folder/);
  await act(1, "start");
  await answer("writer", "Done.\nRESULT: done");
  assert.match(await note(1), /trying again \(1 of 3\)/);
});
test("a bot that is not done is not checked, a missing folder says so, and deleting cleans", async () => {
  await ready("touch ran", world.home);
  await answer("writer", "Which?\nRESULT: needs you");
  assert.equal(await note(1), "writer needs something from you");
  assert.throws(() => readFileSync(`${world.home}/ran`));
  await t.changeTask(1, { title: "Fix it", details: "x", bot: "writer", check_command: "true", check_folder: "/not/here" });
  await act(1, "start");
  await answer("writer", "Ok.\nRESULT: done");
  assert.equal(await note(1), "The check did not run");
  await t.deleteTask(1);
  assert.equal((await query`select count(*) as checks from task_checks`)[0].checks, 0);
});
test("the folder must exist, and a home path works", async () => {
  mkdirSync(`${world.home}/code`, { recursive: true });
  assert.equal(await checkedFolder("~/code/"), `${world.home}/code`);
  await assert.rejects(checkedFolder(""), /Say in which folder/);
  await assert.rejects(checkedFolder("code"), /full path/);
  await assert.rejects(checkedFolder("/not/here"), /was not found/);
});
test("editing changes or removes the check, but not while the bot has the task", async () => {
  await ready("true", "/tmp");
  await courier.advance();
  await assert.rejects(t.changeTask(1, { title: "a", details: "", bot: "writer" }), /Stop it first/);
  assert.equal((await readCheck(1)).command, "true");
  await answer("writer", "Ok.\nRESULT: done");
  await t.changeTask(1, { title: "a", details: "", bot: "writer", check_command: "false", check_folder: "/tmp" });
  assert.equal((await t.readTask(1)).check_command, "false");
  await t.changeTask(1, { title: "b" });
  assert.equal((await readCheck(1)).command, "false");
  await t.changeTask(1, { check_command: "", check_folder: "" });
  assert.equal(await readCheck(1), null);
});
test("a failed check goes back by itself three times for each task, and then the user decides", async () => {
  await ready("false", world.home);
  for (const turn of [1, 2, 3]) {
    await answer("writer", `Try ${turn}.\nRESULT: done`);
    assert.ok((await note(1)).includes(`(${turn} of 3)`), await note(1));
    assert.notEqual(await place(1), "attention");
  }
  await answer("writer", "Try 4.\nRESULT: done");
  assert.equal(await place(1), "attention");
  assert.match(await note(1), /The check did not pass$/);
  assert.equal(sent().length, 4);
  await courier.advance();
  await courier.advance();
  assert.equal(sent().length, 4);
  await act(1, "start");
  await answer("writer", "Try 5.\nRESULT: done");
  assert.equal(await place(1), "attention");
  assert.equal(sent().length, 5);
  await t.deleteTask(1);
  assert.equal((await query`select count(*) as returns from check_returns`)[0].returns, 0);
});
test("a check that can't run, or a task the user stopped, does not go back", async () => {
  await t.createTask({ title: "a", details: "", bot: "writer", check_command: "true", check_folder: "/not/here" });
  await t.startTask(1, "todo");
  await answer("writer", "Ok.\nRESULT: done");
  await courier.advance();
  assert.deepEqual([await place(1), await note(1), sent().length], ["attention", "The check did not run", 1]);
  await t.createTask({ title: "b", details: "", bot: "reviewer", check_command: "touch started; sleep 2; false", check_folder: world.home });
  await t.startTask(2, "todo");
  await courier.advance();
  write("reviewer", "assistant", "Ok.\nRESULT: done");
  world.bots.reviewer = "idle";
  const collecting = courier.advance();
  for (let tries = 0; !isChecking(2) && tries < 1200; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(isChecking(2));
  assert.equal(await note(2), "Running the check");
  await t.stopTask(2);
  await collecting;
  await courier.advance();
  await courier.advance();
  assert.equal((await task(2)).state, "todo");
  assert.equal(sent().length, 2);
});
test("the end of a long answer, where the check is, still reaches the bot", async () => {
  await ready("echo THE_REASON; false", world.home);
  await answer("writer", `${"long ".repeat(3000)}\nRESULT: done`);
  await courier.advance();
  assert.match(sent()[1], /THE_REASON/);
  assert.match(sent()[1], /long long/);
  assert.ok(sent()[1].length < 9500);
});
test("a folder of another repository is refused", async () => {
  const folder = repository();
  const other = `${folder}-other`;
  mkdirSync(`${other}/app`, { recursive: true });
  git("init", "-q", other);
  await ready("true", `${folder}/app`);
  await answer("writer", `Ok.\nFOLDER: ${other}\nRESULT: done`);
  assert.match(await note(1), /^The check did not run: the bot worked in a folder/);
});
