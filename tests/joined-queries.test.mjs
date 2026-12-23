import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cx, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query, queryTogether } = await import(base + "database.js");
const { BotsList } = await import(base + "list.js");
const { changeRoom, createRoom, deleteRoom, roomsVersion } = await import(base + "rooms.js");
const { readBot, selectRoom } = await import(base + "team.js");
const { projectFolder, readTranscript } = await import(base + "transcript.js");

const quiet = { ...cx, spawn() {}, timer: { every() {} } };
const programs = () => world.programs.filter(([command]) => command === "sqlite3");

beforeEach(async () => {
  await prepare();
  Object.assign(world, { beforeExec: null, afterExec: null, usesProgram: false, props: { botsRoot: "~/botz" } });
  await query`insert into bots (name, agent) values ('writer', 'droid')`;
  world.programs = [];
});
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const usesProgram of [false, true]) {
  test(`queries asked together use one program and keep their own answers${usesProgram ? ", with the real sqlite3" : ""}`, async () => {
    world.usesProgram = usesProgram;
    const together = queryTogether();
    const text = `[{"answer":"end"}]\n; it's "é" 🦊`;
    const answers = await Promise.all([together`select ${text} as text`, together`select name from bots where name = 'nobody'`, together`select name, agent from bots where agent = 'droid'`, together`select 1 as one union all select 2`]);
    assert.deepEqual(answers, [[{ text }], [], [{ name: "writer", agent: "droid" }], [{ one: 1 }, { one: 2 }]]);
    assert.equal(programs().length, 1);
    assert.deepEqual(await together`select 3 as three`, [{ three: 3 }]);
    assert.equal(programs().length, 2);
  });
}

test("a failure reaches every query of the group, and the next group works", async () => {
  const together = queryTogether();
  const results = await Promise.allSettled([together`select 1 as one`, together`select * from nowhere`]);
  assert.deepEqual(results.map(({ status }) => status), ["rejected", "rejected"]);
  assert.match(results[0].reason.message, /nowhere/);
  assert.deepEqual(await together`select 1 as one`, [{ one: 1 }]);
});

test("the list reads its five tables with one program", async () => {
  await query`insert into bot_profiles (bot, role) values ('writer', 'Writes')`;
  await query`insert into bot_permissions (bot, permission) values ('writer', 'board')`;
  await query`insert into bot_models (bot, agent, model, effort, label) values ('writer', 'droid', 'm', 'high', 'M')`;
  await createRoom("news", ["writer"]);
  const list = new BotsList();
  list.init(quiet);
  list.names = ["planner", "writer"];
  world.programs = [];
  await list.loadMessages(quiet);
  const loading = programs().filter((args) => args.some((text) => text.includes("from bot_models") && !text.includes("create table")));
  assert.equal(loading.length, 1);
  for (const table of ["from bots", "bot_profiles", "bot_permissions", "bot_models", "room_members"]) assert.ok(loading[0].slice(7).some((text) => text.includes(table)), table);
  assert.equal(programs().filter((args) => args.slice(7).some((text) => text.includes("room_members"))).length, 1);
  assert.equal(world.shared["bots.agents"].writer, "droid");
  assert.equal(world.shared["bots.profiles"].writer.role, "Writes");
  assert.deepEqual(world.shared["bots.permissions"].writer, ["board"]);
  assert.equal(world.shared["bots.models"].writer.droid.label, "M");
  assert.deepEqual(list.rooms.map(({ name, members }) => [name, members]), [["news", ["writer"]]]);
});

test("a room that changes while the list reads is read again", async () => {
  await createRoom("news", ["writer"]);
  const list = new BotsList();
  list.init(quiet);
  list.names = ["writer"];
  const version = roomsVersion();
  world.afterExec = async (sql) => {
    if (!sql.includes("bot_models")) return;
    world.afterExec = null;
    await changeRoom("news", "today", ["writer"]);
  };
  await list.loadMessages(quiet);
  assert.notEqual(roomsVersion(), version);
  assert.deepEqual(list.rooms.map((room) => room.name), ["today"]);
});

for (const [name, change, selected, rooms] of [
  ["created and selected", async () => { await createRoom("fresh", ["writer"]); selectRoom("fresh"); }, "#fresh", ["fresh", "news"]],
  ["renamed", () => changeRoom("news", "today", ["writer"]), "#today", ["today"]],
  ["deleted", () => deleteRoom("news", "writer"), "writer", []],
]) {
  test(`a room ${name} while the messages are read is known, and the selection stays`, async () => {
    await createRoom("news", ["writer"]);
    const list = new BotsList();
    list.init(quiet);
    list.names = ["planner", "writer"];
    await list.loadMessages(quiet);
    selectRoom("news");
    const { latest } = list;
    list.latest = { read: async (bots) => {
      const last = await latest.read(bots);
      await change();
      return last;
    } };
    await list.loadMessages(quiet);
    assert.equal(world.shared["bots.selected"], selected);
    assert.deepEqual(list.rooms.map((room) => room.name).sort(), rooms);
  });
}

const reply = (id, second, conversation) => ({ kind: "reply", id, time: `2026-12-01T00:00:0${second}.000Z`, text: id, conversation });

test("a card that ends while its cut conversation is read doesn't take a later answer", async () => {
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Count', '', 'planner', 'doing')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, 'planner', 'sent', '', '2026-12-01T00:00:01.000Z')`;
  const items = await readTranscript(readBot("planner"), 400, async () => {
    await query`update task_runs set ended_at = '2026-12-01T00:00:05.000Z', state = 'answered'`;
    return [reply("work", 2, 0), reply("later", 9, 1)];
  });
  assert.deepEqual(items.map(({ title, text }) => title ?? text), ["Worked on the task Count", "later"]);
});

test("a conversation that starts with a message of the user takes nothing from the cards", async () => {
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Count', '', 'planner', 'doing')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, 'planner', 'sent', '', '2026-12-01T00:00:01.000Z')`;
  world.programs = [];
  const items = await readTranscript(readBot("planner"), 400, async () => [{ ...reply("hello", 2, 0), kind: "mine" }, reply("answer", 3, 0), reply("later", 9, 1)]);
  assert.deepEqual(items.map(({ title, text }) => title ?? text), ["hello", "answer", "later"]);
  assert.equal(programs().length, 1);
});

test("a conversation reads its agents and its cards with one program, also when it is cut", async () => {
  const folder = projectFolder(`${world.home}/botz/planner`);
  mkdirSync(folder, { recursive: true });
  const time = new Date().toISOString();
  writeFileSync(`${folder}/s.jsonl`, `${JSON.stringify({ type: "assistant", uuid: "a", timestamp: time, message: { content: [{ type: "text", text: "The end of the work" }], stop_reason: "end_turn" } })}\n`);
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Count', '', 'planner', 'done')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, 'planner', 'sent', '', '2026-01-01T00:00:00.000Z')`;
  await query`update task_runs set state = 'answered', ended_at = '2027-01-01T00:00:00.000Z'`;
  world.programs = [];
  const items = await readTranscript(readBot("planner"), 400);
  assert.deepEqual(items.map((item) => item.title), ["Worked on the task Count"]);
  assert.equal(programs().length, 1);
});
