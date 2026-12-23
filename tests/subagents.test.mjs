import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const rooms = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");
const { query } = await import(base + "database.js");
const { RoomCourier } = await import(base + "courier.js");
const { readAgent, transcriptsChanged } = await import(base + "transcript.js");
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
const until = async (isReady) => {
  const limit = realNow() + 20000;
  while (!isReady() && realNow() < limit) await new Promise((resolve) => setTimeout(resolve, 10));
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
after(() => {
  Date.now = realNow;
  rmSync(world.home, { recursive: true, force: true });
});

async function start() {
  await tasks.createTask({ title: "Count", details: "", bot });
  await tasks.startTask(1, "todo");
  await courier.advance();
}

test("a foreground subagent changes nothing in how a task ends", async () => {
  await start();
  call("one", "Read it");
  await followSubagents();
  assert.deepEqual(
    subagentsOf(bot).map((item) => [item.title, item.state, item.ended_at]),
    [["Read it", "running", null]],
  );
  result("one", { status: "completed", agentId: "aone", content: [] });
  write({
    type: "api-request-blob",
    timestamp: undefined,
    sent: { timestamp: now() },
    message: { role: "user", content: [{ tool_use_id: "toolu_one", type: "tool_result", content: "made up" }] },
  });
  call("two", "Break it");
  result("two", "Error: made up", { is_error: true });
  reply("42\nRESULT: done");
  await idle();
  assert.deepEqual(await run(), { state: "answered", reply: "42", problem: null });
  assert.deepEqual(await states(), ["done", "failed"]);
});

for (const early of ["Started one", "Wait\nRESULT: not finished", "Fine\nRESULT: done", "Which?\nRESULT: needs you"]) {
  test(`the answer comes after the background subagent, not before: ${JSON.stringify(early)}`, async () => {
    await start();
    launch("one");
    reply(early);
    await settle();
    await settle();
    assert.equal(await state(), "sent");
    assert.deepEqual(
      subagentsOf(bot).map(({ title, state, ended_at }) => ({ title, state, ended_at })),
      [{ title: "Look at one", state: "running", ended_at: null }],
    );
    wake("one");
    await followSubagents();
    await settle();
    assert.equal(await state(), "sent", "between the notification and the new answer");
    world.bots[bot] = "working";
    await courier.advance();
    reply("All of it\nRESULT: done");
    await idle();
    assert.deepEqual(await run(), { state: "answered", reply: "All of it", problem: null });
    assert.deepEqual(await states(), ["done"]);
  });
}

test("two subagents that end in another order hold the task until the last one", async () => {
  await start();
  launch("one");
  launch("two");
  reply("Two started\nRESULT: not finished");
  await settle();
  wake("two");
  reply("One more\nRESULT: not finished");
  await followSubagents();
  await settle();
  assert.equal(await state(), "sent");
  assert.deepEqual(
    subagentsOf(bot).map((item) => item.state),
    ["running", "done"],
  );
  wakeQueued("one", "failed");
  reply("Both\nRESULT: done");
  await followSubagents();
  await idle();
  assert.equal((await run()).reply, "Both");
  assert.deepEqual(await states(), ["failed", "done"]);
});

test("a turn that ends with no new answer keeps the last one after the pause", async () => {
  await start();
  launch("one");
  reply("Fine\nRESULT: done");
  wake("one");
  await settle();
  assert.equal(await state(), "sent");
  later(21000);
  await settle();
  assert.deepEqual(await run(), { state: "answered", reply: "Fine", problem: null });
});

test("a silent subagent does not hold the task forever", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  later(1790000);
  await settle();
  assert.equal(await state(), "sent");
  later(1830000);
  await settle();
  assert.deepEqual(await run(), { state: "failed", reply: "Wait", problem: "builder says it is not finished" });
  assert.deepEqual(await states(), ["unknown"]);
});

test("a subagent that still writes after its notification is open again", async () => {
  await start();
  launch("one");
  wake("one");
  reply("Asked it for more\nRESULT: not finished");
  own("one", new Date(realNow() + 8000).toISOString());
  await new Promise((resolve) => setTimeout(resolve, 10));
  const file = `${project()}/s/subagents/agent-aone.jsonl`;
  const { utimesSync } = await import("node:fs");
  utimesSync(file, realNow() / 1000 + 9, realNow() / 1000 + 9);
  await settle();
  assert.equal(await state(), "sent");
  assert.deepEqual(await states(), ["running"]);
});

test("a time in the future inside a subagent's file can't hold the task", async () => {
  await start();
  launch("one");
  own("one", "2999-01-01T00:00:00.000Z");
  reply("Wait\nRESULT: not finished");
  later(1830000);
  await settle();
  assert.equal(await state(), "failed");
});

test("a message from the user while a subagent works is part of the task", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  prompt("how is it going?");
  reply("Still waiting");
  await settle();
  assert.equal(await state(), "sent");
  wake("one");
  reply("All of it\nRESULT: done");
  await followSubagents();
  await idle();
  assert.equal((await run()).reply, "All of it");
});

test("a message from the user after the last answer is not part of the task", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  wake("one");
  reply("All of it\nRESULT: done");
  prompt("something private");
  launch("two");
  reply("private answer");
  await settle();
  assert.equal(await state(), "answered");
  assert.equal((await run()).reply, "All of it");
});

test("the terminal closes: the task does not wait for its subagents", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  world.bots[bot] = "offline";
  await courier.advance();
  assert.equal(await state(), "failed");
  assert.deepEqual(await states(), ["unknown"]);
  assert.deepEqual(subagentsOf(bot), []);
});

test("the agent is switched: the task does not wait for its subagents", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  await query`insert into bot_switches (bot, previous, agent) values (${bot}, 'claude', 'droid')`;
  await query`insert or replace into bots (name, agent) values (${bot}, 'droid')`;
  await courier.advance();
  assert.equal(await state(), "failed");
  assert.equal((await run()).reply, "Wait");
  assert.deepEqual(await states(), ["running"]);
});

test("Stop ends the task at once and an old subagent does not hold the next one", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  await tasks.stopTask(1);
  await courier.advance();
  assert.equal(await state(), "stopped");
  await tasks.startTask(1, "todo");
  await courier.advance();
  wakeQueued("one");
  reply("Again\nRESULT: done");
  await idle();
  assert.equal((await run()).reply, "Again");
  assert.deepEqual(await readSubagents(1), []);
});

test("rooms: a subagent of a room turn changes nothing", async () => {
  await rooms.createRoom("one", [bot, "reviewer"]);
  await rooms.readRooms();
  await rooms.postMessage("one", "", "hi", 0, [bot]);
  await courier.advance();
  launch("one");
  reply("Here it is");
  prompt("something private");
  reply("private answer");
  await settle();
  assert.deepEqual(
    (await query`select text from room_messages where sender = ${bot}`).map((row) => row.text),
    ["Here it is"],
  );
});

test("a turn started by a notification is never a message from the user", async () => {
  prompt("hello");
  wake("one");
  wakeQueued("two");
  reply("back");
  const items = await readAgent("claude", { name: bot, folder: `${world.home}/botz/${bot}` }, 100);
  assert.deepEqual(
    items.map((item) => item.kind),
    ["mine", "reply"],
  );
});

test("only a real notification ends a subagent", async () => {
  await start();
  launch("one");
  write({ type: "user", message: { role: "user", content: notice("one", "completed") }, origin: { kind: "peer", name: "reviewer" } });
  launch("two");
  wake("two", "completed", notice("one", "completed"));
  reply("Wait\nRESULT: not finished");
  await settle();
  assert.equal(await state(), "sent");
  assert.deepEqual(await states(), ["running", "done"]);
});

test("titles are cleaned and short, and only the contract is shown", async () => {
  await start();
  launch("one", `Two\u0007 lines\n${"x".repeat(300)}`);
  launch("two", "");
  await followSubagents();
  const [first, second] = subagentsOf(bot);
  assert.deepEqual(Object.keys(first), ["id", "title", "state", "started_at", "ended_at"]);
  assert.ok(first.title.startsWith("Two lines xxx") && first.title.length === 120);
  assert.equal(second.title, null);
});

test("while a subagent is open the files are not read again, and an unchanged list is not shared again", async () => {
  await start();
  launch("one");
  reply("Wait\nRESULT: not finished");
  await settle();
  const before = world.shared["bots.subagents"];
  world.execs = 0;
  for (let step = 0; step < 5; step += 1) await courier.advance();
  assert.equal(world.execs, 0);
  await followSubagents();
  assert.equal(world.shared["bots.subagents"], before);
});

for (const agent of ["droid", "devin"]) {
  test(`${agent}: no list, and no reading for it`, async () => {
    await query`insert or replace into bots (name, agent) values (${bot}, ${agent})`;
    await start();
    launch("one");
    world.execs = 0;
    await followSubagents();
    assert.equal(world.execs, 0);
    assert.deepEqual([subagentsOf(bot), await readSubagents(1)], [[], []]);
  });
}

test("the list that follows every bot refreshes the subagents, and an open conversation does not", async () => {
  await start();
  launch("one");
  const reads = [];
  world.beforeExec = (sql) => reads.push(sql);
  transcriptsChanged([`${world.home}/botz/${bot}`]);
  await query`select 'last read'`;
  assert.deepEqual([reads.length, subagentsOf(bot)], [1, []]);
  transcriptsChanged([`${world.home}/botz`]);
  await until(() => subagentsOf(bot).length);
  assert.deepEqual(
    subagentsOf(bot).map((item) => item.state),
    ["running"],
  );
});

for (const queued of [false, true]) {
  test(`the report that a subagent hands back does not end the task, and a message from another session does${queued ? ", queued" : ""}`, async () => {
    const origin = { kind: "peer", from: "aone", senderTaskId: "aone", name: "general-purpose", body: "made up", handback: true };
    const text = "Another session sent a message";
    await start();
    launch("one");
    reply("Wait\nRESULT: not finished");
    await settle();
    wakeQueued("one");
    if (queued) write({ type: "attachment", attachment: { type: "queued_command", prompt: text, isMeta: true, origin } });
    if (!queued) write({ type: "user", isMeta: true, message: { role: "user", content: text }, origin });
    reply("The number is 8\nRESULT: done");
    write({ type: "user", isMeta: true, message: { role: "user", content: text }, origin: { kind: "peer", name: "reviewer", body: "hi" } });
    reply("Hi to you");
    await followSubagents();
    await settle();
    assert.deepEqual(await run(), { state: "answered", reply: "The number is 8", problem: null });
  });
}
