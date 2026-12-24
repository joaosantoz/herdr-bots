import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, prepare, start, task } from "./support/command.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { continueAll, pauseAll } = await import(base + "pause.js");
const { RoomCourier } = await import(base + "courier.js");
const { actionsFor, noteFor } = await import(base + "board.js");
const { readBot } = await import(base + "team.js");

const realNow = Date.now;
let courier;
let answers;
const newCourier = () => {
  courier = new RoomCourier();
  courier.init(cx);
};
beforeEach(async () => {
  Date.now = realNow;
  await prepare();
  answers = {};
  Object.assign(world, {
    knownAgents: [{ key: "claude", installed: true, run: ["claude"] }],
    answerHc: ([name]) => answers[name],
    onHc: ([name]) => {
      if (name === "run" && !answers.run) world.bots.writer = "starting";
    },
  });
  world.bots.writer = "offline";
  newCourier();
  await as("planner", ["create", "--title", "Fix it", "--bot", "writer"]);
});
after(() => {
  Date.now = realNow;
  cleanUp();
});

const later = (seconds) => {
  Date.now = () => realNow() + seconds * 1000;
};
async function openBots() {
  await courier.advance();
  courier.opener.absences.forEach((_since, name) => courier.opener.absences.set(name, 0));
  await courier.advance();
}
const called = (wanted) => world.hc.filter(([name]) => name === wanted);
const look = async () => {
  const found = await task(1);
  const bot = readBot(found.bot);
  return [t.columnOf(found, bot), noteFor(found, bot), actionsFor(found, bot).map(({ id }) => id)];
};

test("the bot of a card that a bot started is turned on once, receives the task and ends it", async () => {
  await start("planner", 1);
  assert.deepEqual(await look(), ["doing", "Starting writer", ["stop"]]);
  await courier.advance();
  later(2);
  await courier.advance();
  assert.equal(called("run").length, 0);
  later(3);
  await courier.advance();
  await courier.advance();
  const [asked] = called("run");
  assert.deepEqual([called("run").length, asked.slice(0, 13), asked.slice(-2)], [1, ["run", "--json", "--bg", "--no-parent", "--name", "writer", "--cwd", `${world.home}/botz/writer`, "--label", "herdr.space=bots", "--", "sh", "-c"], ["--", "claude"]]);
  assert.equal(called("send").length, 0);
  world.bots.writer = "idle";
  await courier.advance();
  assert.match(called("send")[0].at(-1), /^\[task #1\] Fix it\n/);
  await t.finishRun(1, "Ready");
  assert.equal((await task(1)).state, "done");
  assert.equal(called("run").length, 1);
});

test("two steps before the terminal appears open only one, and a terminal that already exists is not a failure", async () => {
  world.onHc = null;
  await start("planner", 1);
  const [delivery] = await courier.nextDeliveries();
  courier.opener.absences.set("writer", 0);
  await Promise.all([courier.step(delivery), courier.step(delivery)]);
  await courier.advance();
  assert.equal(called("run").length, 1);
  newCourier();
  answers.run = { code: 1, stderr: '{"error":{"kind":"name_taken","message":"a live terminal is already named \\"writer\\""}}' };
  await openBots();
  assert.equal(called("run").length, 2);
  assert.equal((await task(1)).run_state, "waiting");
  world.bots.writer = "idle";
  await courier.advance();
  assert.equal(called("send").length, 1);
});

test("the task is still there when Herdr closes while the bot starts", async () => {
  await start("planner", 1);
  await openBots();
  assert.equal((await task(1)).run_state, "waiting");
  newCourier();
  await openBots();
  world.bots.writer = "idle";
  await courier.advance();
  assert.deepEqual([called("run").length, called("send").length, (await task(1)).run_state], [1, 1, "sent"]);
});

test("a bot that doesn't start leaves the card in Needs you, with the reason, and is not tried again alone", async () => {
  const cases = [
    [() => { world.knownAgents = []; }, "Couldn't start writer. The agent claude is not installed on this computer"],
    [() => { answers.run = { code: 1, stderr: '{"error":{"kind":"bad_cwd","message":"no such folder"}}' }; }, "Couldn't start writer. no such folder"],
    [() => { answers.get = { stdout: '{"exit_code":1}' }; answers.read = { stdout: '{"text":"hello\\nPlease log in\\n\\n"}' }; }, "Couldn't start writer. It closed right after starting: Please log in"],
  ];
  for (const [index, [breakIt, problem]] of cases.entries()) {
    Object.assign(world, { knownAgents: [{ key: "claude", installed: true, run: ["claude"] }], onHc: null });
    answers = {};
    breakIt();
    if (index) await as("planner", ["create", "--title", "Fix it", "--bot", "writer"]);
    await start("planner", index + 1);
    await openBots();
    const runs = called("run").length;
    await courier.advance();
    const found = await task(index + 1);
    assert.deepEqual([t.columnOf(found, readBot("writer")), found.problem, called("run").length], ["attention", problem, runs]);
  }
});

test("a bot that closes without an error, or whose name another terminal has, is given up after 20 seconds", async () => {
  world.onHc = null;
  await start("planner", 1);
  await openBots();
  later(19);
  await courier.advance();
  assert.equal((await task(1)).run_state, "waiting");
  later(21);
  await courier.advance();
  assert.equal((await task(1)).problem, "Couldn't start writer. It closed before it received the task");
  answers.run = { code: 1, stderr: '{"error":{"kind":"name_taken","message":"taken"}}' };
  await start("planner", 1);
  await openBots();
  later(42);
  await courier.advance();
  assert.equal((await task(1)).problem, "Couldn't start writer. Another terminal already has this name");
  assert.equal(called("run").length, 2);
});

test("with everything paused no bot is turned on, also when the pause comes after the line was read", async () => {
  await start("planner", 1);
  const next = await courier.nextDeliveries();
  courier.opener.absences.set("writer", 0);
  await pauseAll();
  await Promise.all(next.map((delivery) => courier.step(delivery)));
  await courier.advance();
  assert.deepEqual([called("run").length, await look()], [0, ["doing", "Paused. It is sent when you continue", ["stop"]]]);
  await continueAll();
  await openBots();
  assert.equal(called("run").length, 1);
});

test("a card that waits for another turns its bot on only when its turn comes", async () => {
  await card({ title: "First", bot: "reviewer" });
  await query`insert into task_needs (task, needs) values (1, 2)`;
  await start("planner", 1);
  await openBots();
  assert.equal(called("run").length, 0);
  await t.moveTask(2, "todo", "done");
  await openBots();
  assert.equal(called("run").length, 1);
});

test("the attempt after a Check that failed also turns the bot on, and a card that the user started doesn't", async () => {
  await start("planner", 1);
  await query`update task_runs set state = 'sent'`;
  await t.returnToBot(1, "Half", "The check failed");
  await openBots();
  assert.equal(called("run").length, 1);
  await t.stopTask(1);
  world.bots.writer = "offline";
  await t.startTask(1, "todo");
  await openBots();
  assert.equal(called("run").length, 1);
  assert.deepEqual(await look(), ["attention", "writer is offline", ["start-bot", "stop"]]);
});

test("something of the user that waits first for the same offline bot doesn't hold the start, and keeps its place", async () => {
  await card({ title: "Of the user" });
  await t.startTask(2, "todo");
  await start("planner", 1);
  await openBots();
  assert.equal(called("run").length, 1);
  world.bots.writer = "idle";
  await courier.advance();
  assert.match(called("send")[0].at(-1), /^\[task #1\] Of the user\n/);
  await t.finishRun(1, "Ready");
  world.bots.writer = "offline";
  await openBots();
  assert.equal((await task(1)).problem ?? "waits", "waits");
});

test("a bot that comes back at once, as when the user changes its agent, is not opened by the app", async () => {
  await start("planner", 1);
  await courier.advance();
  later(2);
  world.bots.writer = "starting";
  await courier.advance();
  world.bots.writer = "offline";
  later(4);
  await courier.advance();
  assert.equal(called("run").length, 0);
});
