import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, cleanUp, prepare, read, refused, start, total } from "./support/command.mjs";
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");

beforeEach(prepare);
after(cleanUp);

const runs = async () => (await query`select count(*) as runs from task_runs`)[0].runs;
const make = (more = {}) => as("planner", ["create", "--title", more.title ?? "Fix it", "--bot", more.bot ?? "writer", ...(more.column ? ["--column", more.column] : [])]);
const send = async (id) => query`update task_runs set state = 'sent', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = (select max(id) from task_runs where task = ${String(id)})`;
const lastRun = async (id) => (await query`select max(id) as id from task_runs where task = ${String(id)}`)[0].id;
async function end(id) {
  await send(id);
  await t.finishRun(await lastRun(id), "Ready");
}
async function fail(id) {
  await send(id);
  await t.leaveUnfinished(await lastRun(id), "Half", "writer says it is not finished");
}

async function fill(count) {
  for (let id = 1; id <= count; id += 1) await make({ title: `Card ${id}` });
}

test("a bot has at most 8 open cards that it started, and one of them can be tried again", async () => {
  await fill(9);
  for (let id = 1; id <= 8; id += 1) assert.equal((await start("planner", id)).code, 0);
  await refused(await start("planner", 9), "You started 8 cards that are still open: 1, 2, 3, 4, 5, 6, 7, 8. Wait until one of them is done. If one needs the user, tell the user.", await total());
  assert.equal((await start("writer", 9)).code, 0);
  await fail(1);
  assert.equal((await start("planner", 1)).code, 0);
  await end(1);
  await make();
  assert.equal((await start("planner", 10)).code, 0);
  await t.stopTask(2);
  await make();
  assert.equal((await start("planner", 11)).code, 0);
});

test("cards that failed and need the user are open too", async () => {
  await fill(9);
  for (let id = 1; id <= 8; id += 1) {
    await start("planner", id);
    await fail(id);
  }
  assert.match((await start("planner", 9)).stderr, /^You started 8 cards that are still open/);
});

test("a card that another bot tries again passes to that bot", async () => {
  await fill(9);
  for (let id = 1; id <= 8; id += 1) await start("planner", id);
  await fail(1);
  await start("writer", 1);
  assert.equal((await start("planner", 9)).code, 0);
});

test("two starts at the same time never pass the limit", async () => {
  await fill(12);
  for (let id = 1; id <= 7; id += 1) await start("planner", id);
  const versions = await Promise.all([8, 9, 10, 11, 12].map(read));
  const results = await Promise.all([8, 9, 10, 11, 12].map((id, index) => start("planner", id, versions[index])));
  assert.deepEqual(results.map(({ code }) => code).toSorted(), [0, 1, 1, 1, 1]);
  assert.equal(await runs(), 8);
});

test("the 21st start of the day is refused without open cards, retries count, and the attempts of the app don't", async () => {
  await fill(4);
  await query`insert into bot_starts (run, bot) select 100 + value, 'planner' from json_each('[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17]')`;
  assert.equal((await start("planner", 1)).code, 0);
  await end(1);
  assert.equal((await start("planner", 2)).code, 0);
  await send(2);
  assert.equal(await t.returnToBot(await lastRun(2), "Half", "The check failed"), true);
  await fail(2);
  assert.equal((await start("planner", 2)).code, 0);
  await end(2);
  const refusal = "You already started 20 cards today, and 20 is the most for one day. Start this one tomorrow, or ask the user to start it.";
  await refused(await start("planner", 3), refusal, await total());
  await t.deleteTask(1);
  await refused(await start("planner", 3), refusal, await total());
  assert.equal((await start("writer", 3)).code, 0);
  assert.equal(await t.startTask(4, "backlog"), true);
});

test("the day is the one of the calendar of the computer", async () => {
  await fill(2);
  const insert = (moment) => query`insert into bot_starts (run, bot, created_at) select 100 + value, 'planner', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', 'localtime', 'start of day', ${moment}, 'utc') from json_each('[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20]')`;
  await insert("-1 seconds");
  assert.equal((await start("planner", 1)).code, 0);
  await query`delete from bot_starts`;
  await insert("+0 seconds");
  assert.match((await start("planner", 2)).stderr, /^You already started 20 cards today/);
});
