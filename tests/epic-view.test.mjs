import "./support/register.mjs";
import { registerHooks } from "node:module";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "./subagents.js" ? { url: new URL("./support/subagents.mjs", import.meta.url).href, shortCircuit: true } : next(specifier, context);
  },
});
const { items: subagents } = await import("./support/subagents.mjs");
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const d = await import(base + "delegations.js");
const { RoomCourier } = await import(base + "courier.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { Board, actionsFor, noteFor } = await import(base + "board.js");
const { Inbox } = await import(base + "inbox.js");
const { Waiting } = await import(base + "waiting.js");
const { lengthOf } = await import(base + "subagents-view.js");
const { readBot } = await import(base + "team.js");

const bots = ["planner", "builder", "designer", "reviewer"];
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
const task = async (id) => (await t.readTasks()).find((candidate) => candidate.id === id);
const ids = (actions) => actions.map((action) => action.id);
let courier;
async function answer(bot, text) {
  await courier.advance();
  write(bot, "assistant", text);
  world.bots[bot] = "idle";
  await courier.advance();
  courier.settled.forEach((_time, key) => courier.settled.set(key, Date.now() - 30000));
  await courier.advance();
  await courier.advance();
}
const plan =
  "PLAN\nBOT: builder\nTASK: API\nDONE WHEN: it builds\nDETAILS: a\nBOT: designer\nTASK: Screen\nDETAILS: b\nBOT: reviewer\nTASK: Review\nDETAILS: c\nEND";
async function planned() {
  await t.createTask({ title: "Login", details: "People can enter", bot: "planner", done_when: "it is live", is_epic: true });
  await d.delegateTask(1);
  await answer("planner", plan);
}
async function approved() {
  await planned();
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await courier.advance();
}
async function board(width = 1200) {
  const view = new Board();
  view.init(cx);
  view.width = width;
  view.render(cx);
  await settle();
  return { view, draw: () => view.render(cx), shown: () => texts(view.render(cx)) };
}
async function open(values) {
  world.props = { botsRoot: "~/botz", overlay: "o", part: "task", ...values };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  return {
    dialog,
    draw: () => dialog.render(cx),
    shown: () => texts(dialog.render(cx)),
    async refresh() {
      dialog.render(cx);
      await settle();
    },
  };
}
async function click(view, id) {
  press(view.draw(), id, cx);
  await settle();
}
async function inbox() {
  const waiting = new Waiting();
  waiting.follow(cx);
  await settle();
  assert.equal(waiting.error, null);
  return waiting.items().map((item) => item.id);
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
    props: { botsRoot: "~/botz", overlay: "o" },
  });
  Object.assign(subagents, { now: {}, last: {}, fails: false });
  await query`insert into bot_profiles (bot, reports_to) values ('builder', 'planner'), ('designer', 'planner'), ('reviewer', 'planner')`;
  await (await import(base + "profiles.js")).loadProfiles();
  courier = new RoomCourier();
  courier.init(cx);
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a new epic has a lead, a team and no skill", async () => {
  mkdirSync(`${world.home}/.claude/skills/rigor`, { recursive: true });
  writeFileSync(`${world.home}/.claude/skills/rigor/SKILL.md`, "---\nname: rigor\ndescription: x\n---\n");
  const view = await open({ task: null });
  assert.ok(view.shown().includes("New task"));
  assert.ok(find(view.draw(), "skill-rigor"));
  await click(view, "skill-rigor");
  await click(view, "kind-epic");
  assert.ok(view.shown().includes("New epic"));
  assert.ok(view.shown().includes("Lead"));
  assert.equal(find(view.draw(), "skills"), null);
  await click(view, "bot-planner");
  assert.ok(view.shown().includes("Team: planner, builder, designer, reviewer"));
  await click(view, "bot-builder");
  assert.ok(view.shown().includes("No bot reports to builder, so it plans tasks for itself."));
  await click(view, "bot-planner");
  view.dialog.title.set_value("Login");
  await click(view, "save-task");
  const made = await task(1);
  assert.deepEqual([made.is_epic, made.bot, made.skill], [true, "planner", ""]);
  assert.deepEqual(ids(actionsFor(made, readBot("planner"))), ["plan", "move-done"]);
  await t.createTask({ title: "Alone", details: "", bot: "planner" });
  assert.deepEqual(ids(actionsFor(await task(2), readBot("planner"))), ["start", "move-backlog", "move-done"]);
  await actionsFor(made, readBot("planner"))[0].press();
  assert.deepEqual([(await task(1)).run_state, (await task(1)).purpose], ["waiting", "plan"]);
});

test("epics are above the columns, never in them, and choosing one filters the tasks", async () => {
  await approved();
  await t.createTask({ title: "Alone", details: "", bot: "builder" });
  const view = await board();
  const inColumns = () => ["todo", "doing", "attention", "done"].flatMap((id) => texts(find(view.draw(), `cards-${id}`)));
  assert.ok(find(view.draw(), "epic-1"));
  assert.equal(find(view.draw(), "task-1"), null);
  for (const id of [2, 3, 4, 5]) assert.ok(find(view.draw(), `task-${id}`), String(id));
  assert.ok(texts(find(view.draw(), "epic-1")).includes("0 of 3"));
  assert.ok(texts(find(view.draw(), "epic-1")).includes("Waiting for its tasks"));
  assert.ok(texts(find(view.draw(), "task-2")).includes("Login"));
  await click(view, "epic-1");
  assert.equal(find(view.draw(), "task-5"), null);
  assert.ok(find(view.draw(), "task-2"));
  await click(view, "filter-designer");
  assert.equal(find(view.draw(), "task-2"), null);
  assert.ok(find(view.draw(), "task-3"));
  const later = await board(400);
  assert.equal(find(later.draw(), "task-2"), null);
  assert.ok(find(later.draw(), "epic-1"));
  assert.ok(find(later.draw(), "column-doing"));
  await click(later, "column-doing");
  assert.ok(find(later.draw(), "task-3"));
  await click(view, "show-everything");
  assert.ok(inColumns().includes("Alone"));
  assert.ok(find(view.draw(), "task-2"));
  await click(view, "epic-1");
  await click(view, "epic-1");
  assert.ok(find(view.draw(), "task-5"));
});

test("every filter has its empty state, and a choice that is gone hides nothing", async () => {
  const none = await board();
  assert.ok(none.shown().includes("No tasks yet"));
  assert.equal(find(none.draw(), "epics"), null);
  assert.ok(find(none.draw(), "first-task"));
  await t.createTask({ title: "Login", details: "", bot: "planner", is_epic: true });
  const view = await board();
  assert.ok(view.shown().includes("No tasks yet"));
  await click(view, "epic-1");
  assert.ok(view.shown().includes("This epic has no tasks yet"));
  await t.createTask({ title: "Alone", details: "", bot: "builder" });
  view.draw();
  await settle();
  assert.ok(view.shown().includes("This epic has no tasks yet"));
  world.shared["bots.boardFilter"] = { epic: 1, bot: "designer" };
  assert.ok(view.shown().includes("No tasks for designer in this epic"));
  await click(view, "epic-1");
  assert.ok(view.shown().includes("No tasks for designer"));
  await click(view, "filter-designer");
  assert.ok(find(view.draw(), "task-2"));
  world.shared["bots.boardFilter"] = { epic: 99, bot: null };
  assert.ok(find(view.draw(), "task-2"));
  await d.delegateTask(1);
  await answer("planner", plan);
  world.shared["bots.boardFilter"] = { epic: 1, bot: null };
  view.draw();
  await settle();
  assert.ok(view.shown().includes("The tasks appear here when you approve the plan"));
  assert.ok(find(find(view.draw(), "epic-1"), "review-plan"));
  const create = await open({ task: null });
  create.dialog.title.set_value("New");
  await click(create, "bot-builder");
  await click(create, "save-task");
  view.draw();
  await settle();
  assert.ok(find(view.draw(), "task-3"));
});

test("many epics: what needs the user comes first, and the rest is one press away", async () => {
  await planned();
  for (let index = 0; index < 45; index += 1) await query`insert into tasks (title, details, bot, state) values (${"Long ".repeat(60)}, '', 'planner', 'todo')`;
  await query`insert into epics (task) select id from tasks where id > 1`;
  const view = await board();
  const row = () => find(view.draw(), "epics").node.kids;
  assert.equal(row().length, 41);
  assert.ok(find(row()[0], "review-plan"));
  await click(view, "more-epics");
  assert.equal(row().length, 46);
});

test("an open epic shows everything, follows what happens, and ends with its answer", async () => {
  await t.createTask({ title: "Login", details: "People can enter", bot: "planner", done_when: "it is live", is_epic: true });
  const view = await open({ task: 1 });
  for (const text of ["Login", "Lead: planner", "To do", "People can enter", "it is live", "No tasks yet"]) assert.ok(view.shown().includes(text), text);
  for (const id of ["edit-task", "delete-task", "plan", "move-done"]) assert.ok(find(view.draw(), id), id);
  await click(view, "plan");
  await answer("planner", plan);
  await view.refresh();
  for (const text of ["Plan to review", "builder · Done when: it builds", "Screen", "Plan ready to review"]) assert.ok(view.shown().includes(text), text);
  assert.equal(world.closed.length, 0);
  await click(view, "review-plan");
  assert.equal(world.opened.at(-1).props.part, "plan");
  assert.deepEqual(world.closed, ["o"]);
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await query`insert into task_needs values (4, 2), (4, 3)`;
  await courier.advance();
  await view.refresh();
  assert.ok(
    view.shown().includes("reviewer · To do · Waits for API, Screen") || view.shown().includes("reviewer · Doing · Waits for API, Screen"),
    view.shown().join("|"),
  );
  assert.deepEqual(find(view.draw(), "epic-content").node.kids.length > 0, true);
  await click(view, "part-3");
  assert.equal(world.opened.at(-1).props.task, 3);
  await answer("builder", "x\nRESULT: done");
  await answer("designer", "y\nRESULT: done");
  await view.refresh();
  assert.ok(view.shown().includes("Doing · 2 of 3 done"));
  await answer("reviewer", "z\nRESULT: done");
  await answer("planner", "All is live.\nRESULT: done");
  await view.refresh();
  for (const text of ["Done · 3 of 3 done", "Final answer", "All is live."]) assert.ok(view.shown().includes(text), text);
  assert.ok(find(view.draw(), "move-todo"));
  view.dialog.comment.type("smaller", cx);
  await click(view, "send");
  assert.equal(view.dialog.error, null);
  assert.equal((await task(1)).run_state, "waiting");
});

test("an epic is edited and deleted from its own screen", async () => {
  await t.createTask({ title: "Login", details: "", bot: "planner", is_epic: true });
  const view = await open({ task: 1, showRequest: true });
  assert.equal(find(view.draw(), "save-task"), null);
  await click(view, "edit-task");
  assert.ok(view.shown().includes("Edit epic"));
  assert.equal(find(view.draw(), "kind-task"), null);
  view.dialog.title.set_value("Sign in");
  await click(view, "save-task");
  assert.deepEqual([(await task(1)).title, (await task(1)).is_epic], ["Sign in", true]);
  const again = await open({ task: 1 });
  await click(again, "delete-task");
  assert.ok(again.shown().includes("Press again to delete"));
  await click(again, "delete-task");
  assert.equal(await task(1), undefined);
});

test("the final answer that was stopped can still be asked for", async () => {
  await approved();
  for (const bot of ["builder", "designer", "reviewer"]) await answer(bot, "x\nRESULT: done");
  await courier.advance();
  assert.equal((await task(1)).purpose, "final");
  world.bots.planner = "idle";
  await t.stopTask(1);
  await query`update task_runs set state = 'stopped' where state = 'stopping'`;
  await query`update tasks set state = 'todo' where id = 1`;
  const epic = await task(1);
  assert.deepEqual(
    actionsFor(epic, readBot("planner")).map((action) => action.label),
    ["Write the result", "Plan", "Mark done"],
  );
  await actionsFor(epic, readBot("planner"))[0].press();
  assert.deepEqual([(await task(1)).purpose, (await task(1)).run_state], ["final", "waiting"]);
});

const slowCx = { ...cx, timer: { every() {}, after() {} } };
const pressOnce = async (draw, more) => {
  press(draw(), "stop", slowCx, more);
  await settle();
};
const drawInbox = async () => {
  const view = new Inbox();
  view.init(cx, { follow: () => null, isUnknown: () => false });
  view.render(cx);
  await settle();
  return () => view.render(cx);
};
const later = async (milliseconds, work) => {
  const now = Date.now;
  Date.now = () => now() + milliseconds;
  try {
    await work();
  } finally {
    Date.now = now;
  }
};

test("discarding a plan asks for a second press, in the inbox and in the open epic", async () => {
  await planned();
  for (const draw of [await drawInbox(), (await open({ task: 1 })).draw]) {
    assert.ok(texts(draw()).includes("Discard"));
    await pressOnce(draw);
    assert.equal((await task(1)).run_state, "planned");
    assert.ok(texts(draw()).includes("Press again to discard"));
    await pressOnce(draw, { click_count: 2 });
    assert.equal((await task(1)).run_state, "planned");
    await later(5001, async () => {
      assert.ok(texts(draw()).includes("Discard"));
      await pressOnce(draw);
      assert.equal((await task(1)).run_state, "planned");
    });
    await later(20000, async () => pressOnce(draw));
    assert.equal((await task(1)).run_state, "planned");
    await later(40000, async () => {
      await pressOnce(draw);
      await pressOnce(draw);
    });
    assert.deepEqual([(await task(1)).state, (await task(1)).run_state], ["todo", "stopped"]);
    await d.delegateTask(1);
    await answer("planner", plan);
  }
});

test("stopping an epic asks for a second press, and one of its tasks stops at the first", async () => {
  await approved();
  const epic = await open({ task: 1 });
  await pressOnce(epic.draw);
  assert.ok(epic.shown().includes("Press again to stop"));
  assert.deepEqual([(await task(1)).state, (await task(2)).run_state], ["doing", "sent"]);
  const view = await board();
  press(find(view.draw(), "task-2"), "stop", cx);
  await settle();
  assert.equal((await task(2)).run_state, "stopping");
  assert.equal((await task(3)).run_state, "sent");
  await pressOnce(epic.draw);
  await pressOnce(epic.draw);
  assert.equal((await task(3)).run_state, "stopping");
});

test("a press on one epic never confirms another", async () => {
  await planned();
  await t.createTask({ title: "Second", details: "", bot: "designer", is_epic: true });
  await d.delegateTask(2);
  await answer("designer", "PLAN\nBOT: designer\nTASK: Draw\nDETAILS: x\nEND");
  assert.equal((await task(2)).run_state, "planned");
  const [first, other] = [await open({ task: 1 }), await open({ task: 2 })];
  await pressOnce(first.draw);
  assert.ok(!other.shown().includes("Press again to discard"));
  await pressOnce(other.draw);
  assert.deepEqual([(await task(1)).run_state, (await task(2)).run_state], ["planned", "planned"]);
});

test("an asked Stop on one epic never stops another", async () => {
  await t.createTask({ title: "First", details: "", bot: "planner", is_epic: true });
  await t.createTask({ title: "Second", details: "", bot: "designer", is_epic: true });
  await d.delegateTask(1);
  await d.delegateTask(2);
  await courier.advance();
  const before = [(await task(1)).run_state, (await task(2)).run_state];
  assert.ok(before.every((state) => ["waiting", "sent"].includes(state)));
  await pressOnce((await open({ task: 1 })).draw);
  await pressOnce((await open({ task: 2 })).draw);
  assert.deepEqual([(await task(1)).run_state, (await task(2)).run_state], before);
});

test("the label changes at the first press and goes back when the 5 seconds end", async () => {
  await planned();
  const { draw } = await open({ task: 1 });
  const timers = [];
  let draws = 0;
  const counted = { ...cx, notify: () => (draws += 1), timer: { after: (time, work) => timers.push([time, () => work(counted)]) } };
  press(draw(), "stop", counted);
  assert.deepEqual([draws, timers.map(([time]) => time)], [1, [5000]]);
  timers[0][1]();
  assert.equal(draws, 2);
});

test("an asked Stop doesn't confirm the Discard of a plan that arrives meanwhile", async () => {
  await t.createTask({ title: "Login", details: "", bot: "planner", is_epic: true });
  await d.delegateTask(1);
  await courier.advance();
  await pressOnce((await open({ task: 1 })).draw);
  await answer("planner", plan);
  const { draw } = await open({ task: 1 });
  assert.ok(texts(draw()).includes("Discard"));
  await pressOnce(draw);
  assert.equal((await task(1)).run_state, "planned");
});

test("under a question, an epic asks for a second press and a common task doesn't", async () => {
  await t.createTask({ title: "Plan it", details: "", bot: "planner", is_epic: true });
  await d.delegateTask(1);
  await courier.advance();
  world.bots.planner = "blocked";
  const draw = await drawInbox();
  assert.ok(find(draw(), "held-1"));
  await pressOnce(draw);
  assert.equal((await task(1)).run_state, "sent");
  await pressOnce(draw);
  assert.equal((await task(1)).run_state, "stopping");
  await t.createTask({ title: "Fix it", details: "", bot: "builder" });
  await t.startTask(2, "todo");
  await courier.advance();
  world.bots = { ...world.bots, planner: "idle", builder: "blocked" };
  await pressOnce(await drawInbox());
  assert.equal((await task(2)).run_state, "stopping");
});

test("a held task is in To do and says for what", async () => {
  await planned();
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await query`insert into task_needs values (4, 2)`;
  const view = await board();
  const held = find(find(view.draw(), "cards-todo"), "task-4");
  assert.ok(held);
  assert.ok(texts(held).includes("Waits for API"));
  assert.ok(texts(held).includes("Login"));
  assert.ok(find(held, "stop"));
});

test("each problem is in the inbox once, as the epic or as its task", async () => {
  await planned();
  assert.deepEqual(await inbox(), ["task-1"]);
  const screen = new Inbox();
  screen.init(cx, { follow() {}, freeOption: () => -1 });
  screen.render(cx);
  await settle();
  const shown = screen.render(cx);
  assert.ok(texts(shown).includes("Epic"));
  assert.ok(find(shown, "review-plan"));
  const card = await task(1);
  await d.approvePlan(card, card.plan);
  await courier.advance();
  assert.deepEqual(await inbox(), []);
  await answer("builder", "Which?\nRESULT: needs you");
  assert.deepEqual(await inbox(), ["task-2"]);
  screen.render(cx);
  await settle();
  assert.ok(texts(screen.render(cx)).includes("Login"));
  await t.moveTask(2, "doing", "todo");
  await courier.advance();
  assert.deepEqual(await inbox(), ["task-1"]);
  await t.startTask(2, "todo");
  assert.deepEqual(await inbox(), []);
  world.bots.builder = "offline";
  assert.deepEqual(await inbox(), ["task-2"]);
  world.bots.builder = "idle";
  world.bots.designer = "blocked";
  assert.deepEqual(await inbox(), ["question-designer"]);
  world.bots.designer = "working";
  world.bots.planner = "blocked";
  assert.deepEqual(await inbox(), ["question-planner"]);
});

test("epics made with Delegate before are epics, and their database does not change", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(old, /epics/);
  execFileSync("sqlite3", [
    path,
    `${old}; insert into tasks (title, details, bot, state) values ('Old', 'x', 'planner', 'done'), ('Part', '', 'builder', 'done'), ('Alone', '', 'builder', 'todo');
    insert into delegations (task, state) values (1, 'ended'); insert into subtasks values (2, 1, 0); insert into task_runs (task, bot, state, comment, reply) values (1, 'planner', 'answered', '', 'Fine'), (2, 'builder', 'answered', '', 'ok'); insert into delegation_runs values (1, 1, 'final');`,
  ]);
  const view = await board();
  assert.ok(texts(find(view.draw(), "epic-1")).includes("1 of 1"));
  await click(view, "epic-1");
  assert.ok(find(view.draw(), "task-2"));
  assert.equal(find(view.draw(), "task-3"), null);
  assert.ok((await open({ task: 1 })).shown().includes("Fine"));
  assert.equal((await query`select count(*) as count from epics`)[0].count, 0);
});

test("an old epic with a skill can still change it", async () => {
  await t.createTask({ title: "Old", details: "", bot: "planner", skill: "gone", is_epic: true });
  assert.deepEqual(ids(actionsFor(await task(1), readBot("planner"))), ["choose-skill", "move-done"]);
  const view = await open({ task: 1 });
  await click(view, "choose-skill");
  assert.ok(find(view.draw(), "no-skill") || view.shown().some((text) => text.startsWith("Skill")));
  await click(view, "no-skill");
  await click(view, "save-task");
  assert.equal((await task(1)).skill, "");
});

test("a lead or a bot that no longer exists is said, and another can be chosen", async () => {
  await approved();
  const { planner, builder, ...left } = world.shared["bots.agents"];
  world.shared["bots.agents"] = left;
  world.bots = { designer: "idle", reviewer: "idle" };
  const view = await board();
  assert.ok(find(view.draw(), "epic-1"));
  const shown = await open({ task: 1 });
  assert.ok(shown.shown().includes("Lead: planner"));
  await t.createTask({ title: "Next", details: "", bot: "planner", is_epic: true });
  const next = await task(5);
  assert.equal(noteFor(next, readBot("planner")), "planner no longer exists");
  assert.deepEqual(
    actionsFor(next, readBot("planner")).map((action) => action.label),
    ["Choose lead", "Mark done"],
  );
  const edit = await open({ task: 5 });
  await click(edit, "choose-bot");
  assert.ok(edit.shown().includes("planner no longer exists. Choose another bot."));
  await click(edit, "bot-designer");
  await click(edit, "save-task");
  assert.equal((await task(5)).bot, "designer");
  await t.createTask({ title: "Lost", details: "", bot: "builder" });
  await t.startTask(6, "todo");
  assert.deepEqual(ids(actionsFor(await task(6), readBot("builder"))), ["choose-bot", "stop"]);
  assert.ok((await inbox()).includes("task-6"));
});

test("subagents are only shown: a count on the card and a list in the task", async () => {
  await t.createTask({ title: "Big", details: "", bot: "builder" });
  await t.startTask(1, "todo");
  const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
  const found = [
    { id: "a", title: "Read\nthe API", state: "running", started_at: ago(200), ended_at: null },
    { id: "b", title: null, state: "done", started_at: ago(300), ended_at: ago(255) },
    { id: "c", title: "Test", state: "failed", started_at: null, ended_at: null },
    { id: "d", title: "Lost", state: "unknown", started_at: ago(9), ended_at: null },
  ];
  subagents.now.builder = found;
  const view = await board();
  const card = () => texts(find(view.draw(), "task-1"));
  assert.ok(!card().some((text) => /subagent/.test(text)));
  await courier.advance();
  view.draw();
  await settle();
  assert.ok(card().includes("1 subagent running"));
  subagents.now.builder = [found[0], { ...found[0], id: "e" }];
  assert.ok(card().includes("2 subagents running"));
  subagents.now.builder = found.slice(1);
  assert.ok(!card().some((text) => /subagent/.test(text)));
  subagents.last[1] = found;
  const task1 = await open({ task: 1 });
  const list = find(task1.draw(), "subagents");
  assert.deepEqual(texts(list), ["Read the API", "Running · 3m", "No description", "Done · 45s", "Test", "Failed", "Lost", "State unknown"]);
  const clickable = (node) => (node?.node ? node.node.calls.some(([key]) => key === "on_click") || node.node.kids.some(clickable) : false);
  assert.equal(clickable(list), false);
  subagents.last[1] = found.slice(0, 1);
  subagents.now.builder = [];
  await task1.refresh();
  assert.equal(texts(find(task1.draw(), "subagents")).length, 2);
  subagents.last = {};
  assert.equal(find((await open({ task: 1 })).draw(), "subagents"), null);
  subagents.fails = true;
  assert.ok((await open({ task: 1 })).shown().includes("Couldn't read the subagents: no access"));
  assert.deepEqual(
    [
      lengthOf({ state: "running", started_at: ago(5) }),
      lengthOf({ state: "done", started_at: ago(7300), ended_at: ago(0) }),
      lengthOf({ state: "running", started_at: "?" }),
    ],
    ["less than 1m", "2h 1m", null],
  );
});
