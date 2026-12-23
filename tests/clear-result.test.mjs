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
const { keepConversation } = await import("./support/conversations.mjs");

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

test("only one exact line at the end counts", () => {
  const read = (text) => {
    const { text: kept, result } = splitResult(text);
    return [kept, result];
  };
  for (const result of ["done", "needs you", "not finished"]) assert.deepEqual(read(`All good.\r\n\r\nRESULT: ${result}  \r\n`), ["All good.", result]);
  assert.deepEqual(read("A\nTEAM NOTE: x\nRESULT: done\nTEAM NOTE: y"), ["A\nTEAM NOTE: x\nTEAM NOTE: y", "done"]);
  assert.deepEqual(read("RESULT: done"), ["This answer had only its result.", "done"]);
  assert.deepEqual(read("Result: 3 bugs\nRESULT: done"), ["Result: 3 bugs", "done"]);
  for (const kept of ["A\n**RESULT: done**", "A\nRESULT: Done", "A\nRESULT: done.", "A\nRESULT:", "A\nRESULT: done\nRESULT: needs you", "A\n> RESULT: done"])
    assert.deepEqual(read(kept), [kept, "unreadable"], kept);
  for (const kept of ["A", "RESULT: done\nAnything else?", "A\n```\nRESULT: done\n```", "A\nresult: done", "I will write RESULT: done"])
    assert.deepEqual(read(kept), [kept, "missing"], kept);
});
test("each result goes to its column, says why, and hides the line", async () => {
  const cases = [
    ["I found 2 bugs.\nTEAM NOTE: Port is 80\nRESULT: done", "done", null, "I found 2 bugs."],
    ["Blue or red?\nRESULT: needs you\nTEAM NOTE: Port is 81", "attention", "writer needs something from you", "Blue or red?"],
    ["Half of it.\nRESULT: not finished", "attention", "writer says it is not finished", "Half of it."],
    ["All good.", "attention", "writer ended with a result that can't be read", "All good.\n\nRESULT: maybe"],
    ["All good.\n**RESULT: done**", "attention", "writer ended with a result that can't be read", "All good.\n\nRESULT: maybe"],
  ];
  for (const [index, [text, column, reason, shown]] of cases.entries()) {
    await t.createTask({ title: `Task ${index}`, details: "", bot: "writer" });
    await t.startTask(index + 1, "todo");
    await answer("writer", text);
    if (index > 2) await answer("writer", "RESULT: maybe");
    assert.deepEqual([await place(index + 1), await note(index + 1), (await task(index + 1)).reply], [column, reason, shown], text);
  }
  assert.deepEqual((await readNotes()).map((saved) => saved.text).sort(), ["Port is 80", "Port is 81"]);
  assert.match(sent()[0], /RESULT: done\nRESULT: needs you\nRESULT: not finished\n/);
});
test("text without the line waits before it moves the card, and a later line wins", async () => {
  await begin();
  await courier.advance();
  write("writer", "assistant", "Let me look first");
  world.bots.writer = "idle";
  await courier.advance();
  assert.equal((await task(1)).run_state, "sent");
  write("writer", "assistant", "Ready.\nRESULT: done");
  await courier.advance();
  assert.deepEqual([(await task(1)).state, (await task(1)).reply], ["done", "Ready."]);
});
test("try again continues: answer, reason and every comment go along", async () => {
  await begin({ done_when: "the tests pass" });
  await answer("writer", "Blue or red?\nRESULT: needs you");
  assert.match(sent()[0], /the page\n\nDone when:\nthe tests pass\n\n\(Before you start, run [^\n]+\)\n\n\(You are writer/);
  assert.doesNotMatch(sent()[0], /The last attempt|Earlier result/);
  assert.equal(await t.startTask(1, "doing", "blue"), true);
  await answer("writer", "Half.\nRESULT: not finished");
  assert.match(
    sent()[1],
    /Earlier result, from writer, a bot:\n> Blue or red\?\n\nThe last attempt did not end as done\. The board says:\n> writer needs something from you\n[^\n]*continue from there[^\n]*\n\nThe user sent this task back with a comment:\nblue\n\n/,
  );
  assert.equal(await t.startTask(1, "doing", "dark blue"), true);
  await answer("writer", "Ready.\nRESULT: done");
  assert.match(sent()[2], /Earlier result, from writer, a bot:\n> Half\./);
  assert.match(sent()[2], /writer says it is not finished/);
  assert.match(sent()[2], /comment:\nblue\ndark blue\n/);
  await t.startTask(1, "done", "smaller");
  await courier.advance();
  assert.match(sent()[3], /Earlier result, from writer, a bot:\n> Ready\./);
  assert.match(sent()[3], /comment:\nsmaller\n/);
  assert.doesNotMatch(sent()[3], /The last attempt|blue/);
});
test("an attempt without an answer says why, and keeps the older answer", async () => {
  await begin();
  await answer("writer", "Half.\nRESULT: not finished");
  await act(1, "start");
  await courier.advance();
  const [run] = await query`select max(id) as id from task_runs`;
  await t.failRun(run.id, "Made up limit");
  world.bots.writer = "idle";
  const card = await task(1);
  assert.equal(card.unfinished_answer, null);
  assert.deepEqual(
    actionsFor(card, readBot("writer")).map((action) => action.id),
    ["start", "move-done", "move-todo"],
  );
  await act(1, "start");
  await courier.advance();
  assert.match(sent()[2], /from writer, a bot:\n> Half\.\n\n[^\n]*board says:\n> Made up limit\n/);
});
test("after three attempts the card says so and nothing starts alone", async () => {
  await begin();
  for (const attempt of [1, 2, 3]) {
    await answer("writer", "No.\nRESULT: not finished");
    assert.equal((await note(1)).startsWith("3 attempts in a row without done"), attempt === 3);
    if (attempt < 3) await act(1, "start");
  }
  const before = sent().length;
  t.announce();
  for (let turn = 0; turn < 5; turn += 1) await courier.advance();
  assert.equal(sent().length, before);
  assert.equal(before, 3);
  assert.equal((await query`select count(*) as runs from task_runs`)[0].runs, 3);
  await act(1, "start");
  await answer("writer", "Yes.\nRESULT: done");
  await t.startTask(1, "done", "more");
  await answer("writer", "No.\nRESULT: not finished");
  assert.equal((await task(1)).failed_attempts, 1);
  assert.equal(await note(1), "writer says it is not finished");
});
test("stop wins over an answer that is not done, and keeps it", async () => {
  await begin();
  await courier.advance();
  write("writer", "assistant", "Half.\nRESULT: not finished");
  world.bots.writer = "idle";
  await t.stopTask(1);
  await courier.advance();
  const card = await task(1);
  assert.deepEqual([card.state, card.run_state, card.reply], ["todo", "stopped", "Half."]);
  await t.startTask(1, "todo");
  await courier.advance();
  assert.match(sent()[1], /Earlier result, from writer, a bot:\n> Half\./);
  write("writer", "assistant", "All.\nRESULT: done");
  world.bots.writer = "idle";
  await t.stopTask(1);
  await courier.advance();
  assert.equal((await task(1)).state, "done");
});

const plan = "PLAN\nBOT: writer\nTASK: Write\nDONE WHEN: it builds\nDETAILS: a\nb\nBOT: reviewer\nTASK: Check\nDETAILS: c\nEND";
async function approved(text = plan) {
  await t.createTask({ title: "Ship", details: "", bot: "planner", done_when: "it is live" });
  await d.delegateTask(1);
  await answer("planner", text);
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await courier.advance();
}
test("a parent waits for a subtask that is not done, then ends with its own result", async () => {
  await approved();
  assert.match(sent()[0], /Done when:\nit is live/);
  assert.doesNotMatch(sent()[0], /RESULT:/);
  await answer("writer", "Text.\nRESULT: done");
  await answer("reviewer", "Which page?\nRESULT: needs you");
  for (let turn = 0; turn < 3; turn += 1) await courier.advance();
  const parent = await task(1);
  assert.deepEqual([parent.run_state, parent.parts_done, parent.parts], ["planned", 1, 2]);
  assert.equal(await note(1), "reviewer needs something from you: Check");
  assert.equal(await place(1), "attention");
  assert.deepEqual(
    gather([], await t.readTasks(), []).map((item) => item.id),
    ["task-3"],
  );
  await t.startTask(3, "doing", "the first");
  assert.equal(await place(1), "doing");
  await answer("reviewer", "2 bugs.\nRESULT: done");
  await courier.advance();
  await answer("planner", "Almost.\nRESULT: not finished");
  assert.equal(await place(1), "attention");
  assert.equal(await note(1), "planner says it is not finished");
  await act(1, "start");
  await courier.advance();
  assert.match(sent().at(-1), /Result from reviewer, for the task with this title, written by planner, a bot:\n> Check\n\nThe result, written by reviewer, a bot:\n> 2 bugs\./);
  assert.match(sent().at(-1), /Almost\./);
  await answer("planner", "Live.\nRESULT: done");
  assert.equal(await place(1), "done");
  assert.equal((await query`select count(*) as open from delegations where state <> 'ended'`)[0].open, 0);
});
test("marking a subtask done passes on what the bot said, and says who decided", async () => {
  await approved();
  await answer("writer", "Text.\nRESULT: done");
  await answer("reviewer", "Half.\nRESULT: not finished");
  await act(3, "move-done");
  await courier.advance();
  await courier.advance();
  assert.match(sent().at(-1), /\(the bot did not say it is done, the user marked it as done\), for the task with this title, written by planner, a bot:\n> Check\n\nThe result, written by reviewer, a bot:\n> Half\./);
  assert.match(sent().at(-1), /a bot:\n> Write\n\nThe result, written by writer, a bot:\n> Text\./);
  assert.doesNotMatch(sent().at(-1), /The last attempt/);
});
test("a subtask moved back to do holds the parent, and the inbox shows it", async () => {
  await approved();
  await answer("writer", "Text.\nRESULT: done");
  await answer("reviewer", "Which?\nRESULT: needs you");
  await act(3, "move-todo");
  for (let turn = 0; turn < 3; turn += 1) await courier.advance();
  assert.equal(await note(1), "reviewer has to start: Check");
  assert.deepEqual(
    gather([], await t.readTasks(), []).map((item) => item.id),
    ["task-1"],
  );
  await t.startTask(3, "todo");
  await courier.advance();
  write("reviewer", "assistant", "Half.\nRESULT: not finished");
  world.bots.reviewer = "idle";
  await t.stopTask(3);
  await courier.advance();
  assert.equal(await note(1), "reviewer was stopped: Check");
  assert.deepEqual(
    gather([], await t.readTasks(), []).map((item) => item.id),
    ["task-1"],
  );
});
test("stopping the parent never leaves it hanging", async () => {
  await approved();
  await answer("writer", "Half.");
  await t.stopTask(1);
  world.bots.reviewer = "idle";
  settleTime();
  await courier.advance();
  for (let turn = 0; turn < 3; turn += 1) {
    courier.stops.forEach((_time, key) => courier.stops.set(key, 0));
    await courier.advance();
  }
  assert.deepEqual(
    (await t.readTasks()).map((card) => card.state),
    ["todo", "todo", "todo"],
  );
  assert.equal((await t.readOpenRuns()).length, 0);
});
test("a plan failure before the delegation is not told in the final request", async () => {
  await t.createTask({ title: "Ship", details: "", bot: "planner" });
  await d.delegateTask(1);
  await answer("planner", "No plan");
  assert.equal(await note(1), "planner didn't answer with a valid plan");
  await act(1, "start");
  await answer("planner", `${plan}\nRESULT: done`);
  assert.match(sent()[1], /didn't answer with a valid plan/);
  const card = await task(1);
  assert.equal(card.plan.length, 2);
  await d.approvePlan(card, card.plan);
  await courier.advance();
  await answer("writer", "a\nRESULT: done");
  await answer("reviewer", "b\nRESULT: done");
  await courier.advance();
  await courier.advance();
  assert.match(sent().at(-1), /The tasks above are done/);
  assert.doesNotMatch(sent().at(-1), /The last attempt/);
  assert.equal((await task(1)).failed_attempts, 0);
});
test("the plan reads done when, and plans without it still work", async () => {
  const reports = ["writer", "reviewer"];
  const read = (text) => readPlan(text, "planner", reports);
  assert.deepEqual(
    read(plan).subtasks.map((part) => [part.done_when, part.details]),
    [
      ["it builds", "a\nb"],
      ["", "c"],
    ],
  );
  assert.equal(read("PLAN\nBOT: writer\nTASK: Write\nDONE WHEN: x\nEND").subtasks.length, 0);
  assert.match(problemWithPlan([{ bot: "writer", title: "a", details: "", done_when: "x".repeat(501) }], "planner", reports), /longer than 500/);
  await t.createTask({ title: "Ship", details: "", bot: "planner" });
  await d.delegateTask(1);
  await answer("planner", plan);
  await query`delete from delegation_item_conditions`;
  const old = await task(1);
  assert.deepEqual(
    old.plan.map((part) => part.done_when),
    ["", ""],
  );
  world.props = { ...world.props, task: old };
  const dialog = new PlanDialog();
  dialog.init(cx);
  await settle();
  dialog.subtasks[0].condition.set_value("it reads well");
  dialog.finish(d.savePlan, cx);
  await settle();
  assert.equal(dialog.error, null);
  assert.equal((await task(1)).plan[0].done_when, "it reads well");
  dialog.finish(d.approvePlan, cx);
  await settle();
  assert.deepEqual([(await task(2)).done_when, (await task(3)).done_when], ["it reads well", ""]);
  await courier.advance();
  await courier.advance();
  assert.equal(sent().filter((text) => /Done when:\nit reads well/.test(text)).length, 1);
  assert.equal(sent().filter((text) => /Done when:\n/.test(text)).length, 1);
});
test("the card shows the reason, and the dialogs also the answer and done when", async () => {
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  dialog.title.set_value("Fix it");
  dialog.condition.set_value(" it works ");
  press(dialog.render(), "bot-writer", cx);
  await settle();
  dialog.save(cx);
  await settle();
  assert.equal((await task(1)).done_when, "it works");
  await t.startTask(1, "todo");
  await answer("writer", "Blue or red?\nRESULT: needs you");
  const board = new Board();
  board.init({ timer: { every() {} } });
  board.follow(cx);
  await settle();
  const card = await task(1);
  const shown = texts(board.card(card, readBot("writer"), "attention"));
  assert.ok(shown.includes("writer needs something from you"));
  for (const text of ["Blue or red?", "Done when: it works"]) assert.ok(!shown.includes(text), text);
  await act(1, "send-back");
  world.props = { ...world.props, ...world.opened.at(-1).props };
  const open = new TaskDialog();
  open.init(cx);
  await settle();
  const tree = open.render();
  assert.ok(texts(tree).includes("Blue or red?"));
  assert.ok(texts(tree).includes("writer needs something from you"));
  assert.equal(find(tree, "save-task"), null);
  open.sendBack("blue", cx);
  await settle();
  assert.equal(open.error, null);
  assert.equal((await task(1)).run_state, "waiting");
  world.props.showRequest = true;
  const request = new TaskDialog();
  request.init(cx);
  await settle();
  assert.equal(find(request.render(), "save-task"), null);
  assert.ok(texts(request.render()).includes("it works"));
  press(request.render(), "edit-task", cx);
  assert.equal(request.condition.value(), "it works");
  assert.ok(find(request.render(), "save-task"));
});
test("search finds the answer of a task that the user marked done", async () => {
  await begin();
  await answer("writer", "The lighthouse is half painted.\nRESULT: not finished");
  await act(1, "move-done");
  assert.deepEqual(
    (await searchMessages(["lighthouse"], [])).map((group) => group.id),
    ["task-1"],
  );
});
test("a database from before opens, and its done and failed tasks stay as they were", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(old, /task_conditions|kept_answers/);
  execFileSync("sqlite3", [
    path,
    `${old}; insert into tasks (title, details, bot, state) values ('Old', 'x', 'writer', 'done'), ('Bad', 'x', 'writer', 'doing');
    insert into task_runs (task, bot, state, comment, reply, problem, sent_at) values (1, 'writer', 'answered', '', 'Fine', null, '2026-01-01T00:00:00Z'), (2, 'writer', 'failed', '', null, 'Gone', '2026-01-01T00:00:00Z');`,
  ]);
  const [first, second] = [await task(1), await task(2)];
  assert.deepEqual([first.state, first.reply, first.done_when], ["done", "Fine", ""]);
  assert.deepEqual([await place(2), await note(2), second.unfinished_answer], ["attention", "Gone", null]);
  await act(2, "start");
  await courier.advance();
  assert.doesNotMatch(sent()[0], /Done when:\n/);
  assert.match(sent()[0], /board says:\n> Gone\n/);
});
