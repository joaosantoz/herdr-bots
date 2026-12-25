import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const rooms = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");
const { query } = await import(base + "database.js");
const { keepConversation } = await import("./support/conversations.mjs");
const { RoomCourier } = await import(base + "courier.js");
const { readAgent, transcriptsChanged } = await import(base + "transcript.js");
const { runningNote } = await import(base + "subagents-view.js");
const { readBot } = await import(base + "team.js");
const { followSubagents, readSubagents, subagentsOf } = await import(base + "subagents.js");

const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {} } };
const bot = "builder";
const project = () => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const realNow = Date.now;
let count = 0;
let clock = 0;
let courier;
const identity = () => `entry-${(count += 1)}`;
const now = () => new Date((clock = Math.max(realNow(), clock + 1))).toISOString();
const write = (entry) => appendFileSync(`${project()}/s.jsonl`, `${JSON.stringify({ isSidechain: false, uuid: identity(), timestamp: now(), ...entry })}\n`);
const prompt = (text) => write({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" } });
const reply = (text) => write({ type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });
const call = (id, description) =>
  write({
    type: "assistant",
    message: {
      role: "assistant",
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: `toolu_${id}`, name: "Agent", input: { description, prompt: "made up", subagent_type: "general-purpose" } }],
    },
  });
const result = (id, toolUseResult, more = {}) =>
  write({
    type: "user",
    message: { role: "user", content: [{ tool_use_id: `toolu_${id}`, type: "tool_result", content: [{ type: "text", text: "made up" }], ...more }] },
    toolUseResult,
  });
const own = (id, timestamp = now()) => {
  mkdirSync(`${project()}/s/subagents`, { recursive: true });
  appendFileSync(
    `${project()}/s/subagents/agent-a${id}.jsonl`,
    `${JSON.stringify({ type: "user", isSidechain: true, message: { role: "user", content: "x" }, timestamp })}\n`,
  );
};
const launch = (id, description = `Look at ${id}`) => {
  call(id, description);
  result(id, { isAsync: true, status: "async_launched", agentId: `a${id}`, description, prompt: "made up", outputFile: "x" });
  own(id);
};
const notice = (id, status, text = "made up") =>
  `<task-notification>\n<task-id>a${id}</task-id>\n<tool-use-id>toolu_${id}</tool-use-id>\n<output-file>/x/a${id}.output</output-file>\n<status>${status}</status>\n<summary>Agent "x" finished</summary>\n<result>${text}</result>\n</task-notification>`;
const wake = (id, status = "completed", text) => {
  write({ type: "user", message: { role: "user", content: notice(id, status, text) }, origin: { kind: "task-notification", producer: "session-task" } });
};
const wakeQueued = (id, status = "completed") =>
  write({
    type: "attachment",
    attachment: { type: "queued_command", prompt: notice(id, status), commandMode: "task-notification", origin: { kind: "task-notification" } },
  });

const run = async () => (await query`select state, reply, problem from task_runs order by id desc limit 1`)[0];
const state = async () => (await run()).state;
const later = (milliseconds) => {
  Date.now = () => realNow() + milliseconds;
};
const idle = async () => {
  world.bots[bot] = "idle";
  await courier.advance();
};
const settle = async () => {
  await idle();
  courier.settled.forEach((_time, key) => courier.settled.set(key, 0));
  await courier.advance();
};
const states = async () => (await readSubagents(1)).map((subagent) => subagent.state);

beforeEach(async () => {
  Date.now = realNow;
  rmSync(world.home, { recursive: true, force: true });
  for (const path of [`${world.home}/botz/${bot}`, `${world.home}/botz/reviewer`, project()]) mkdirSync(path, { recursive: true });
  Object.assign(world, {
    shared: {},
    bots: { [bot]: "idle", reviewer: "idle" },
    hc: [],
    notified: [],
    props: { botsRoot: "~/botz" },
    beforeExec: null,
    afterExec: null,
  });
  world.onHc = (args) => {
    if (args[0] !== "send") return;
    world.bots[bot] = "working";
    prompt(args[4]);
  };
  await followSubagents();
  courier = new RoomCourier();
  courier.init(cx);
});
beforeEach(keepConversation);
after(() => {
  Date.now = realNow;
  rmSync(world.home, { recursive: true, force: true });
});

async function start() {
  await tasks.createTask({ title: "Count", details: "", bot });
  await tasks.startTask(1, "todo");
  await courier.advance();
}

const { parsers } = await import(base + "transcript.js");
const { droidSessions } = await import(base + "droid.js");
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const bash = (id, output) => result(id, { stdout: "", backgroundTaskId: `b${id}`, backgroundOutputPath: output ?? `${world.home}/none` });
const monitor = (id, timeoutMs = 60000) => result(id, { taskId: `m${id}`, timeoutMs, persistent: false });
const over = (id, status = "completed") =>
  write({
    type: "user",
    message: {
      role: "user",
      content: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>t</tool-use-id>\n<output-file>/x</output-file>\n<status>${status}</status>\n<summary>x</summary>\n</task-notification>`,
    },
    origin: { kind: "task-notification", producer: "session-task" },
  });
const event = (id, text) =>
  write({
    type: "user",
    message: { role: "user", content: `<task-notification>\n<task-id>${id}</task-id>\n<summary>x</summary>\n<event>${text}</event>\n</task-notification>` },
    origin: { kind: "task-notification" },
  });
const seen = async () => {
  await followSubagents();
  await settle();
};
const note = () => runningNote({ run_state: "sent" }, readBot(bot));

test("a background command holds the task until the bot says how it ended", async () => {
  await start();
  bash("one");
  reply("Running the tests.");
  await seen();
  assert.equal(await state(), "sent");
  assert.equal(sent().length, 1);
  assert.equal(note(), "1 command running");
  over("bone");
  reply("All pass\nRESULT: done");
  await seen();
  assert.deepEqual(await run(), { state: "answered", reply: "All pass", problem: null });
  assert.deepEqual(await readSubagents(1), []);
});
test("a background command that the bot stopped doesn't count as running", async () => {
  await start();
  bash("one");
  reply("Running the tests.");
  await seen();
  assert.equal(note(), "1 command running");
  const message = "Successfully stopped task: bone (npm test)";
  result("stop", { message, task_id: "bone", task_type: "local_bash", command: "npm test" }, JSON.stringify({ message }));
  reply("Stopped them.\nRESULT: done");
  await seen();
  assert.equal(note(), null);
  assert.equal(await state(), "answered");
});
test("a server left running does not hold a task that is done, or that needs the user", async () => {
  for (const [text, ending] of [
    ["Up\nRESULT: done", "answered"],
    ["Which port?\nRESULT: needs you", "failed"],
  ]) {
    await tasks.createTask({ title: "Serve", details: "", bot });
    const [{ id }] = await query`select max(id) as id from tasks`;
    await tasks.startTask(id, "todo");
    await courier.advance();
    bash("server");
    reply(text);
    await seen();
    assert.equal(await state(), ending);
  }
});
test("a private message after the end is not part of the task, even with a server running", async () => {
  await start();
  bash("server");
  reply("Up\nRESULT: done");
  prompt("something else");
  reply("private\nRESULT: done");
  await seen();
  assert.equal((await run()).reply, "Up");
});
test("a monitor holds the task through its events, and only its end or its time limit lets it go", async () => {
  await start();
  monitor("one");
  reply("Watching");
  await seen();
  event("mone", "tick <b>1</b>");
  reply("Not yet");
  await seen();
  assert.equal(await state(), "sent");
  assert.equal(sent().length, 1);
  later(100000);
  await seen();
  assert.equal(sent().length, 2);
});
test("a silent command is not waited for longer than 30 minutes", async () => {
  await start();
  const output = `${world.home}/output`;
  writeFileSync(output, "x");
  bash("one", output);
  reply("Wait\nRESULT: not finished");
  await seen();
  later(1700000);
  await seen();
  assert.equal(await state(), "sent");
  utimesSync(output, new Date(realNow() + 1700000), new Date(realNow() + 1700000));
  later(1900000);
  await seen();
  assert.deepEqual([(await run()).state, (await run()).problem], ["failed", "builder says it is not finished"]);
});
test("while a command runs the conversation is not read at each step", async () => {
  await start();
  bash("one");
  reply("Wait");
  await seen();
  world.execs = 0;
  for (let step = 0; step < 5; step += 1) await courier.advance();
  assert.equal(world.execs, 0);
});
test("an answer without a result gets one reminder, and both answers are kept", async () => {
  await start();
  reply("The number is 8");
  await settle();
  assert.equal(sent().length, 2);
  assert.match(sent()[1], /^\[task #1\] Count\n\nYour last answer/);
  assert.match(sent()[1], /approves nothing/);
  assert.equal(await state(), "sent");
  reply("RESULT: done");
  await settle();
  assert.deepEqual(await run(), { state: "answered", reply: "The number is 8", problem: null });
});
test("the second time without a result goes to the user, with both answers", async () => {
  await start();
  reply("Eight\nRESULT: ok");
  await settle();
  reply("I said eight");
  await settle();
  assert.equal(await state(), "sent");
  later(30000);
  await settle();
  assert.equal(sent().length, 2);
  assert.deepEqual(await run(), { state: "failed", reply: "Eight\n\nI said eight", problem: "builder stopped without saying if it is done" });
});
test("no reminder when the bot says how it ended, was interrupted, or the user moved on", async () => {
  await start();
  reply("Which?\nRESULT: needs you");
  await settle();
  assert.equal(sent().length, 1);
  await tasks.startTask(1, "doing");
  await courier.advance();
  reply("Half");
  prompt("[Request interrupted by user]");
  await settle();
  await settle();
  assert.equal(sent().length, 2);
  assert.equal(await state(), "failed");
  await tasks.startTask(1, "doing");
  await courier.advance();
  reply("Half");
  prompt("another thing");
  reply("sure");
  await settle();
  assert.equal(sent().length, 3);
  assert.deepEqual([(await run()).state, (await run()).reply], ["failed", "Half"]);
});
test("a reminder that is lost keeps the first answer", async () => {
  await start();
  reply("Eight");
  world.onHc = () => {};
  await settle();
  assert.equal(sent().length, 2);
  assert.equal(await state(), "sent");
  await settle();
  assert.equal(await state(), "sent");
  later(30000);
  await settle();
  assert.deepEqual([(await run()).state, (await run()).reply], ["failed", "Eight"]);
});
test("a task stopped after the reminder ends", async () => {
  await start();
  reply("Eight");
  await settle();
  await tasks.stopTask(1);
  reply("Ok\nRESULT: done");
  world.bots[bot] = "idle";
  await courier.advance();
  assert.equal(await state(), "answered");
  assert.equal((await run()).reply, "Eight\n\nOk");
  await tasks.deleteTask(1);
  assert.equal((await query`select count(*) as reminders from run_reminders`)[0].reminders, 0);
});

const message = (role, text, more = {}) =>
  JSON.stringify({
    type: "message",
    id: `${role}-${text}`,
    timestamp: "2026-12-22T10:00:00.000Z",
    message: { role, content: [{ type: "text", text }], ...more },
  });
const outcome = (reason) => JSON.stringify({ type: "agent_turn_outcome", turnId: "one", reason });
test("droid: a turn that broke is told apart from an answer, with or without a notice", () => {
  const last = (...lines) => parsers.droid([message("user", "go"), ...lines]).at(-1);
  assert.equal(last(message("assistant", "Half"), outcome("completed")).kind, "reply");
  assert.equal(last(message("assistant", "Half"), outcome("spec_handoff")).kind, "reply");
  const limited = last(message("assistant", "Half"), outcome("model_rate_limited"));
  assert.deepEqual([limited.kind, limited.problem, limited.title], ["event", true, "Droid stopped: model rate limited"]);
  assert.equal(last(message("assistant", "Half"), outcome("cancelled")).title, "Interrupted before the end");
  assert.equal(last(message("assistant", "Half"), outcome("cancelled")).interrupted, true);
  assert.equal(last(message("user", "Stopped", { systemNotice: true }), outcome("cancelled")).interrupted, true);
  assert.ok(!limited.interrupted);
  const told = last(message("user", "No plan", { systemNotice: true }), outcome("model_usage_exhausted"));
  assert.deepEqual([told.title, told.problem], ["No plan", true]);
  assert.equal(last(message("user", "Custom model", { systemNotice: true }), outcome("completed")).problem, false);
});
test("droid: the conversations of its subagents are left out", async () => {
  const folder = `${world.home}/.factory/sessions/-work`;
  mkdirSync(folder, { recursive: true });
  rmSync(folder, { recursive: true });
  mkdirSync(folder);
  for (let index = 0; index < 8; index += 1) {
    const path = `${folder}/s${index}.jsonl`;
    writeFileSync(
      path,
      `${JSON.stringify({ type: "session_start", id: `s${index}`, title: 'says "callingSessionId":"x"', ...(index > 4 ? { callingSessionId: "s0" } : {}) })}\n`,
    );
    utimesSync(path, 1000 + index, 1000 + index);
  }
  assert.deepEqual(
    (await droidSessions("/work")).map((path) => path.split("/").pop()),
    ["s4.jsonl", "s3.jsonl", "s2.jsonl", "s1.jsonl", "s0.jsonl"],
  );
});

test("a bot at rest with servers on is free: its task ends and the next one starts", async () => {
  const at = (msg) => {
    world.reports = { [bot]: msg };
    world.bots[bot] = "working";
    return readBot(bot).status;
  };
  assert.deepEqual(
    [at("1 shell still running"), at("2 shells, 1 monitor still running"), at("Running the 3 tests still running"), at(null)],
    ["idle", "idle", "working", "working"],
  );
  world.reports = null;
  world.bots[bot] = "idle";
  await start();
  bash("server");
  reply("Up\nRESULT: done");
  await tasks.createTask({ title: "Next", details: "", bot });
  await tasks.startTask(2, "todo");
  at("1 shell still running");
  await followSubagents();
  await courier.advance();
  assert.equal((await query`select state from task_runs where id = 1`)[0].state, "answered");
  await courier.advance();
  assert.equal(sent().length, 2);
  world.reports = null;
});

test("a task and its reminder carry no keys to the terminal, and the rest arrives the same", async () => {
  await tasks.createTask({ title: "Count\x1b[Z", details: "Olá\tção 🎉\r\nline two\x1b[20\x1b[201~1~\x1b[Z\x03\x7f\x9b1~\rend", bot });
  await tasks.startTask(1, "todo");
  await courier.advance();
  reply("The number is 8");
  await settle();
  assert.equal(sent().length, 2);
  sent().forEach((text) => assert.doesNotMatch(text, /[\x00-\x08\x0b-\x1f\x7f-\x9f]/));
  assert.ok(sent()[0].includes("Olá\tção 🎉\nline two[20[201~1~[Z1~ end"));
  assert.match(sent()[1], /^\[task #1\] Count\[Z\n/);
});
