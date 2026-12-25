import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { appendFileSync, chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { UsageReader } = await import(base + "usage.js");
const { projectFolder } = await import(base + "transcript.js");
const { droidProject } = await import(base + "droid.js");
const { devinDatabase } = await import(base + "devin.js");

const names = ["editor", "scout", "writer"];
const home = (bot) => `${world.home}/botz/${bot}`;
const project = (bot) => projectFolder(home(bot));
let reader;
let count;

function line(bot, input) {
  count += 1;
  const usage = { input_tokens: input, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  return `${JSON.stringify({ type: "assistant", cwd: home(bot), timestamp: new Date().toISOString(), requestId: `r${count}`, message: { id: `m${count}`, model: "m", usage } })}\n`;
}

const write = (bot, input, file = "s") => appendFileSync(`${project(bot)}/${file}.jsonl`, line(bot, input));
const totals = async () => Object.fromEntries((await query`select bot, sum(input) as input from usage_responses group by bot order by bot`).map(({ bot, input }) => [bot, input]));
const failures = () => world.shared["bots.usage"].failed;

async function read() {
  world.programs = [];
  await reader.read();
  const { programs } = world;
  world.programs = null;
  return { finds: programs.filter(([command]) => command === "find").length, own: programs.filter((args) => args[0] === "sqlite3" && args.at(-1).includes("from usage_sources where bot")).length };
}

function duringReading(work) {
  world.beforeExec = async (sql) => {
    if (!sql.includes("select bot, path, position")) return;
    world.beforeExec = null;
    await work();
  };
}

function create(bot) {
  mkdirSync(home(bot), { recursive: true });
  mkdirSync(project(bot), { recursive: true });
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  names.forEach(create);
  Object.assign(world, { shared: {}, bots: {}, props: { botsRoot: "~/botz" }, beforeExec: null, afterExec: null, programs: null, cutOutput: null });
  count = 0;
  names.forEach((name, index) => write(name, 10 ** index));
  reader = new UsageReader();
  reader.names = names;
  await reader.read();
  assert.deepEqual(await totals(), { editor: 1, scout: 10, writer: 100 });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("with nothing new, one search and one query serve every bot", async () => {
  assert.deepEqual(await read(), { finds: 1, own: 0 });
  assert.deepEqual(await totals(), { editor: 1, scout: 10, writer: 100 });
});

test("only the bot that wrote is read, also in a new conversation and in a subagent", async () => {
  write("scout", 20);
  assert.deepEqual(await read(), { finds: 2, own: 1 });
  write("scout", 30, "second");
  await read();
  mkdirSync(`${project("scout")}/s/subagents`, { recursive: true });
  write("scout", 40, "s/subagents/agent-a");
  await read();
  assert.deepEqual(await totals(), { editor: 1, scout: 100, writer: 100 });
  assert.deepEqual(await read(), { finds: 1, own: 0 });
});

test("a folder without permission fails alone, and the others are read", async (context) => {
  write("editor", 2);
  write("writer", 200);
  chmodSync(project("scout"), 0);
  context.after(() => chmodSync(project("scout"), 0o755));
  await read();
  assert.deepEqual(Object.keys(failures()), ["scout"]);
  assert.match(failures().scout, /Permission denied/);
  assert.deepEqual(await totals(), { editor: 3, scout: 10, writer: 300 });
  chmodSync(project("scout"), 0o755);
  write("scout", 20);
  await read();
  assert.deepEqual(failures(), {});
  assert.deepEqual(await totals(), { editor: 3, scout: 30, writer: 300 });
});

test("a conversation that can't be opened stays pending and is read when it opens", async (context) => {
  const path = `${project("scout")}/s.jsonl`;
  write("scout", 20);
  write("writer", 200);
  chmodSync(path, 0);
  context.after(() => chmodSync(path, 0o644));
  await read();
  assert.deepEqual(await totals(), { editor: 1, scout: 10, writer: 300 });
  chmodSync(path, 0o644);
  await read();
  assert.deepEqual(await totals(), { editor: 1, scout: 30, writer: 300 });
});

test("a conversation with broken lines counts the good ones, for its own bot", async () => {
  appendFileSync(`${project("scout")}/s.jsonl`, `{"type":"assistant","message":{"us\n\u0000\u0001\n${line("scout", 20)}{"type":"assistant","half`);
  write("writer", 200);
  await read();
  assert.deepEqual(failures(), {});
  assert.deepEqual(await totals(), { editor: 1, scout: 30, writer: 300 });
});

test("a conversation that gets smaller is read again", async () => {
  write("scout", 20);
  await read();
  writeFileSync(`${project("scout")}/s.jsonl`, line("scout", 5));
  await read();
  assert.deepEqual(await totals(), { editor: 1, scout: 35, writer: 100 });
});

test("a conversation of Antigravity is counted from where the reading stopped", async () => {
  const root = `${world.home}/.gemini/antigravity-cli`;
  const logs = `${root}/brain/11-22/.system_generated/logs`;
  mkdirSync(logs, { recursive: true });
  const answer = (index, input) => appendFileSync(`${logs}/transcript_full.jsonl`, `${JSON.stringify({ step_index: index, type: "PLANNER_RESPONSE", created_at: "2026-12-25T10:00:00Z", model: "g", input_tokens: input, cache_read_tokens: 1, output_tokens: 1 })}\n`);
  writeFileSync(`${root}/history.jsonl`, `${JSON.stringify({ display: "hi", timestamp: 1, workspace: home("editor"), conversationId: "11-22" })}\n`);
  answer(1, 1000);
  await read();
  assert.deepEqual(await totals(), { editor: 1001, scout: 10, writer: 100 });
  assert.deepEqual(await read(), { finds: 1, own: 0 });
  answer(2, 2000);
  await read();
  assert.deepEqual(await totals(), { editor: 3001, scout: 10, writer: 100 });
});

test("a Droid session is read again when only its settings changed", async () => {
  const folder = droidProject(home("editor"));
  mkdirSync(folder, { recursive: true });
  const message = { type: "message", id: "d", timestamp: new Date().toISOString(), message: { role: "assistant", content: [] } };
  const settings = (input) => writeFileSync(`${folder}/s.settings.json`, JSON.stringify({ model: "m", tokenUsage: { inputTokens: input, outputTokens: 1, cacheCreationTokens: 0, cacheReadTokens: 0 } }));
  writeFileSync(`${folder}/s.jsonl`, `${JSON.stringify(message)}\n`);
  settings(1000);
  await read();
  assert.deepEqual(await totals(), { editor: 1001, scout: 10, writer: 100 });
  assert.deepEqual(await read(), { finds: 1, own: 0 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  settings(2000);
  await read();
  assert.deepEqual(await totals(), { editor: 2001, scout: 10, writer: 100 });
});

test("a Droid session that grows with the same settings is read", async () => {
  const folder = droidProject(home("editor"));
  mkdirSync(folder, { recursive: true });
  const message = (id) => `${JSON.stringify({ type: "message", id, timestamp: new Date().toISOString(), message: { role: "assistant", content: [] } })}\n`;
  writeFileSync(`${folder}/s.settings.json`, JSON.stringify({ model: "m" }));
  writeFileSync(`${folder}/s.jsonl`, message("one"));
  await read();
  const position = async () => Number((await query`select position from usage_sources where path = ${`${folder}/s.jsonl`}`)[0].position);
  const before = await position();
  appendFileSync(`${folder}/s.jsonl`, message("two"));
  await read();
  assert.ok((await position()) > before);
});

for (const [name, part] of [["list of files", "find"], ["list of what was read", "sqlite3"]]) {
  test(`when the ${name} is too long to arrive whole, every bot is read one by one`, async () => {
    write("editor", 2);
    write("writer", 200);
    world.cutOutput = (command, args) => command === part && (command === "find" ? args.length > 11 : args.at(-1).includes("select bot, path, position"));
    await read();
    world.cutOutput = null;
    assert.deepEqual(failures(), {});
    assert.equal(world.shared["bots.usage"].error, null);
    assert.deepEqual(await totals(), { editor: 3, scout: 10, writer: 300 });
  });
}

test("the new messages of Devin are counted, each for the bot of its folder", async () => {
  mkdirSync(dirname(devinDatabase()), { recursive: true });
  const inDevin = (sql) => execFileSync("sqlite3", [devinDatabase(), sql]);
  const message = (session, input) => `insert into message_nodes (session_id, node_id, chat_message, created_at) values ('${session}', '${session}-${input}', json('{"role":"assistant","metadata":{"metrics":{"input_tokens":${input},"output_tokens":1}}}'), unixepoch())`;
  inDevin(`create table sessions (id text, working_directory text, model text); create table message_nodes (row_id integer primary key, session_id text, node_id text, chat_message text, created_at integer);
    insert into sessions values ('one', '${home("editor")}', 'm'), ('two', '${home("scout")}', 'm'); ${message("one", 1000)}; ${message("two", 2000)};`);
  await read();
  assert.deepEqual(await totals(), { editor: 1001, scout: 2010, writer: 100 });
  inDevin(message("two", 3000));
  await read();
  assert.deepEqual(await totals(), { editor: 1001, scout: 5010, writer: 100 });
});

test("a bot created during a reading is read in the next one", async () => {
  duringReading(() => {
    create("new");
    write("new", 7);
    reader.follow([...names, "new"]);
  });
  write("scout", 20);
  await read();
  assert.equal(reader.pending, true);
  await read();
  assert.deepEqual(await totals(), { editor: 1, new: 7, scout: 30, writer: 100 });
});

test("a bot deleted during a reading keeps its numbers, and the others are read", async () => {
  duringReading(() => [home("scout"), project("scout")].forEach((folder) => rmSync(folder, { recursive: true })));
  write("scout", 20);
  write("writer", 200);
  await read();
  assert.deepEqual(failures(), {});
  assert.deepEqual(await totals(), { editor: 1, scout: 10, writer: 300 });
});

test("a bot renamed during a reading mixes no numbers", async () => {
  duringReading(() => {
    renameSync(home("scout"), home("ranger"));
    create("ranger");
    write("ranger", 5);
    reader.follow(["editor", "ranger", "writer"]);
  });
  write("scout", 20);
  await read();
  await read();
  assert.deepEqual(await totals(), { editor: 1, ranger: 5, scout: 30, writer: 100 });
});
