import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { readBot } = await import(base + "team.js");
const { followSubagents, readRunSubagents, readSubagents, subagentsOf } = await import(base + "subagents.js");

const bot = "builder";
const project = () => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const path = (name = "s") => `${project()}/${name}.jsonl`;
const started = Date.now() - 60000;
const filler = (size) => line({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(size) }] } });
let records = 0;
let copies = 0;
let run;

function line(entry) {
  records += 1;
  return `${JSON.stringify({ isSidechain: false, uuid: `record-${records}`, timestamp: new Date(started + records * 10).toISOString(), ...entry })}\n`;
}

const call = (id) => line({ type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${id}`, name: "Agent", input: { description: `Look at ${id}` } }] } });
const answer = (id, toolUseResult) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `toolu_${id}`, content: "é made up" }] }, toolUseResult });
const launched = (id) => answer(id, { isAsync: true, status: "async_launched", agentId: `a${id}` });
const notice = (id, status) => line({ type: "user", origin: { kind: "task-notification" }, message: { content: `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n</task-notification>` } });
const command = (id) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `toolu_${id}`, content: "started" }] }, toolUseResult: { backgroundTaskId: id, backgroundOutputPath: `${world.home}/${id}.output` } });
const stop = (id) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_stop", content: "stopped" }] }, toolUseResult: { message: `Successfully stopped task: ${id}`, task_id: id } });
const append = (text, name) => appendFileSync(path(name), text);
const read = (reader = readRunSubagents) => reader(run, "claude", readBot(bot));
const states = async () => Object.fromEntries((await read()).map((subagent) => [subagent.title ?? subagent.id, subagent.state]));

async function readWhole() {
  copies += 1;
  return read((await import(`${base}subagents.js?copy=${copies}`)).readRunSubagents);
}

const hideStart = () => writeFileSync(path(), readFileSync(path(), "utf8").replace("Look at one", "Look at 111"));

beforeEach(async () => {
  records = 0;
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
  mkdirSync(project(), { recursive: true });
  Object.assign(world, { shared: { "bots.agents": { [bot]: "claude" } }, bots: { [bot]: "working" }, hc: [], props: { botsRoot: "~/botz" } });
  await query`select 1`;
  run = { id: (copies += 1), bot, sent_at: new Date(started - copies).toISOString() };
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("the lines already read are not read again", async () => {
  append(call("one") + filler(500));
  assert.deepEqual(await states(), { "Look at one": "running" });
  hideStart();
  append(answer("one", { status: "completed" }) + call("two"));
  assert.deepEqual(await states(), { "Look at one": "done", "Look at two": "running" });
});

test("reading by parts finds the same as reading everything, wherever a part ends", async () => {
  mkdirSync(`${project()}/s/subagents`, { recursive: true });
  writeFileSync(`${project()}/s/subagents/agent-atwo.jsonl`, line({ type: "user", isSidechain: true, message: { content: "x" } }));
  const text = [call("one"), filler(300), answer("one", { status: "completed" }), call("two"), launched("two"), command("shell"), notice("atwo", "completed"), call("three"), command("other"), stop("other"), answer("three", "Error"), notice("shell", "failed")].join("");
  writeFileSync(`${world.home}/shell.output`, "x");
  const bytes = Buffer.from(text);
  for (let from = 0; from < bytes.length; from += 157) {
    append(bytes.subarray(from, from + 157));
    assert.deepEqual(await read(), await readWhole());
  }
  assert.equal((await read()).length, 5);
});

test("a line written in two halves is read once it is whole", async () => {
  const text = call("one");
  append(filler(10) + text.slice(0, 60));
  assert.deepEqual(await states(), {});
  append(text.slice(60));
  assert.deepEqual(await states(), { "Look at one": "running" });
});

for (const [name, replace] of [
  ["another file, bigger", (text) => { writeFileSync(`${path()}.new`, text); renameSync(`${path()}.new`, path()); }],
  ["the same file written again, bigger", (text) => writeFileSync(path(), text)],
]) {
  test(`${name}: everything is read again`, async () => {
    append(call("one"));
    assert.deepEqual(await states(), { "Look at one": "running" });
    replace(call("two") + filler(2000));
    assert.deepEqual(await states(), { "Look at two": "running" });
  });
}

test("a file that gets smaller is read again", async () => {
  append(call("one") + filler(2000));
  await read();
  writeFileSync(path(), call("two"));
  assert.deepEqual(await states(), { "Look at two": "running" });
});

test("after a compaction the subagents from before it are still there", async () => {
  append(call("one"));
  await read();
  append(line({ type: "user", isCompactSummary: true, message: { content: "Summary" } }) + answer("one", { status: "completed" }));
  assert.deepEqual(await states(), { "Look at one": "done" });
});

test("a new conversation has only its own subagents, and going back keeps the others", async () => {
  append(call("one"));
  await read();
  await new Promise((resolve) => setTimeout(resolve, 20));
  append(call("two"), "second");
  assert.deepEqual(await states(), { "Look at two": "running" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  append(answer("one", { status: "completed" }));
  assert.deepEqual(await states(), { "Look at one": "done" });
});

test("an earlier start time reads everything again", async () => {
  const early = run;
  append(call("one"));
  run = { ...early, sent_at: new Date(Date.parse(early.sent_at) + 30000).toISOString() };
  assert.deepEqual(await states(), {});
  run = early;
  assert.deepEqual(await states(), { "Look at one": "running" });
});

test("another file with the same ending is read again", async () => {
  append(call("one") + filler(500));
  await read();
  writeFileSync(`${path()}.new`, readFileSync(path(), "utf8").replace("Look at one", "Look at 111"));
  renameSync(`${path()}.new`, path());
  assert.deepEqual(await states(), { "Look at 111": "running" });
});

test("a background subagent from the lines already read is still followed", async () => {
  mkdirSync(`${project()}/s/subagents`, { recursive: true });
  append(call("one") + launched("one") + notice("aone", "completed"));
  assert.deepEqual(await states(), { "Look at one": "done" });
  writeFileSync(`${project()}/s/subagents/agent-aone.jsonl`, `${JSON.stringify({ timestamp: new Date().toISOString() })}\n`);
  append(filler(10));
  assert.deepEqual(await states(), { "Look at one": "running" });
});

test("more commands than fit in the arguments of a program are all found", async () => {
  append(Array.from({ length: 9500 }, (_empty, index) => command(`shell-${index}-${"x".repeat(60)}`)).join(""));
  assert.equal((await read()).length, 9500);
  append(command("last"));
  assert.equal((await read()).length, 9501);
  append(filler(10));
  assert.equal((await read()).length, 9501);
});

test("an entry of another type with odd content is ignored", async () => {
  append(call("one"));
  append(`${JSON.stringify({ type: "attachment", timestamp: new Date().toISOString(), message: { content: [null] }, attachment: { type: "queued_command", commandMode: "task-notification", prompt: "<task-notification>" } })}\n`);
  assert.deepEqual(await states(), { "Look at one": "running" });
});

test("two readings at the same time lose nothing", async () => {
  append(call("one"));
  await read();
  append(call("two"));
  const first = read();
  append(call("three"));
  await Promise.all([first, read()]);
  assert.deepEqual(await states(), { "Look at one": "running", "Look at two": "running", "Look at three": "running" });
});

async function openCard(sentAt) {
  await query`insert or ignore into tasks (id, title, details, bot, state) values (1, 'Card', '', ${bot}, 'doing')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, ${bot}, 'sent', '', ${sentAt})`;
}

const closeCard = (endedAt) => query`update task_runs set state = 'answered', ended_at = ${endedAt} where ended_at is null`;
const summary = (subagents) => subagents.map(({ title, state }) => [title, state]);
const inCard = async () => summary(await readSubagents(1));
const inChat = async () => {
  await followSubagents();
  return summary(subagentsOf(bot));
};

for (const [name, next] of [["the model", "claude"], ["the agent", "droid"]]) {
  test(`${name} changes with the card open: its subagents stay, once each`, async () => {
    await openCard(run.sent_at);
    append(call("one") + filler(500));
    assert.deepEqual(await inChat(), [["Look at one", "running"]]);
    await query`insert into bot_switches (bot, previous, agent, created_at) values (${bot}, 'claude', ${next}, ${new Date().toISOString()})`;
    world.shared["bots.agents"] = { [bot]: next };
    append(answer("one", { status: "completed" }) + call("two"));
    assert.deepEqual(await inChat(), [["Look at one", "done"], ["Look at two", "running"]]);
    assert.deepEqual(await inCard(), [["Look at one", "done"], ["Look at two", "running"]]);
  });
}

test("a card that closes and opens again loses nothing and repeats nothing", async () => {
  await openCard(run.sent_at);
  append(call("one"));
  assert.deepEqual(await inChat(), [["Look at one", "running"]]);
  append(answer("one", { status: "completed" }));
  records += 1;
  const closed = new Date(started + records * 10).toISOString();
  await closeCard(closed);
  assert.deepEqual(await inChat(), []);
  assert.deepEqual(await inCard(), [["Look at one", "done"]]);
  append(call("between"));
  assert.deepEqual(await inCard(), [["Look at one", "done"]]);
  records += 1;
  await openCard(new Date(started + records * 10).toISOString());
  append(call("two"));
  assert.deepEqual(await inChat(), [["Look at two", "running"]]);
  append(answer("two", { status: "completed" }) + call("three"));
  assert.deepEqual(await inChat(), [["Look at two", "done"], ["Look at three", "running"]]);
  assert.deepEqual(await inCard(), [["Look at two", "done"], ["Look at three", "running"]]);
});
