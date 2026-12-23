import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, lines, prepare, read, refused, showLayout, start, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { continueAll, pauseAll } = await import(base + "pause.js");
const { RoomCourier } = await import(base + "courier.js");

let courier;
beforeEach(async () => {
  await prepare();
  courier = new RoomCourier();
  courier.init(cx);
});
after(cleanUp);

const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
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

test("an owner starts any card and another bot only its own, from the backlog and from To do", async () => {
  await make();
  await make({ column: "todo" });
  await card({ bot: "reviewer" });
  const started = await start("planner", 1);
  assert.deepEqual([started.code, started.stderr, started.stdout], [0, "", "Card 1 was started for writer, as task 1. Its version is now 4. You receive a message when it is done, fails or needs someone.\n"]);
  assert.deepEqual([(await task(1)).state, (await task(1)).run_state, await lines(1)], ["doing", "waiting", ["planner created it", "planner started it"]]);
  await refused(await start("writer", 3), "Card 3 belongs to reviewer. Only a board owner can change it.", await total());
  assert.equal((await start("writer", 2)).stdout, "Card 2 was started for writer, as task 2. Its version is now 5. You receive it when you finish what you are doing.\n");
  assert.equal((await start("planner", 3)).code, 0);
});

test("the message says the bot that started the attempt, and never the user", async () => {
  await card();
  await start("planner", 1);
  await courier.advance();
  assert.match(sent()[0], /^\[task #1\] Fix it\n\n\(The user created this card\. planner, a bot, started this attempt\.\)\n/);
  assert.doesNotMatch(sent()[0], /The user started/);
  assert.match((await as("writer", ["confirm", "1"])).stdout, /^Started by: planner, a bot$/m);
});

test("a card that is with its bot, waits, is done or changed after it was read is not started", async () => {
  await make();
  const old = await read(1);
  await as("planner", ["comment", "1", "Look"]);
  await refused(await start("planner", 1, old), "Card 1 changed after you read it. Run bots board show 1, and decide again with its new version.", await total());
  await start("planner", 1);
  await refused(await start("planner", 1), "Card 1 was already started, and waits for writer.", await total());
  await send(1);
  await refused(await start("planner", 1), "Card 1 is with writer now. You can only comment on it.", await total());
  await t.finishRun(1, "Ready");
  await refused(await start("planner", 1), "Card 1 is done. Only the user can start it again.", await total());
  assert.equal((await as("planner", ["start", "1"])).code, 2);
  await refused(await as("planner", ["start", "9", "--version", "1"]), "Card 9 was not found.", await total());
  assert.equal(await runs(), 1);
});

test("a bot tries again a card that failed, with the comment of the user, and after 3 failures only the user can", async () => {
  await card();
  await t.startTask(1, "todo", "use blue");
  await fail(1);
  await start("planner", 1);
  await courier.advance();
  assert.match(sent()[0], /planner, a bot, started this attempt\.[\s\S]*Earlier result, from writer, a bot:\n> Half\n\n[\s\S]*The user sent this task back with a comment:\nuse blue\n/);
  await fail(1);
  assert.equal((await start("planner", 1)).code, 0);
  await fail(1);
  await refused(await start("planner", 1), "Card 1 failed 3 times in a row. Only the user can try again now. Comment on the card to say what you found.", await total());
  assert.equal(await t.startTask(1, "doing"), true);
  await fail(1);
  await refused(await start("planner", 1), "Card 1 failed 4 times in a row. Only the user can try again now. Comment on the card to say what you found.", await total());
});

test("an attempt that never reached the bot counts as a failure, and an answer starts the count again", async () => {
  await make();
  for (const _attempt of [1, 2, 3]) {
    await start("planner", 1);
    await query`update task_runs set state = 'sending' where state = 'waiting'`;
    await t.failUnsentRun(await lastRun(1), "Not sent");
  }
  assert.match((await start("planner", 1)).stderr, /^Card 1 failed 3 times in a row/);
  await t.startTask(1, "doing");
  await end(1);
  await t.startTask(1, "done", "more");
  await fail(1);
  assert.equal((await start("planner", 1)).code, 0);
});

test("a card that the user stopped or put back in the backlog is started only by the user, whatever a bot does to it", async () => {
  const refusal = (id) => `The user stopped card ${id} or put it back in the backlog. Only the user can start it now. Comment on the card to ask.`;
  await make();
  await start("planner", 1);
  await t.stopTask(1);
  await make({ column: "todo" });
  await t.moveTask(2, "todo", "backlog");
  await make();
  await start("planner", 3);
  await send(3);
  await t.stopTask(3);
  await t.endStoppedRun(await lastRun(3));
  await make();
  await start("planner", 4);
  await fail(4);
  await t.moveTask(4, "doing", "todo");
  for (const id of [1, 2, 3, 4]) {
    await refused(await start("planner", id), refusal(id), await total());
    await as("planner", ["edit", String(id), "--title", "Other", ...(await read(id))]);
    await as("planner", ["comment", String(id), "Please"]);
    await as("planner", ["assign", String(id), "reviewer", ...(await read(id))]);
    for (const column of ["todo", "backlog"]) await as("planner", ["move", String(id), column, ...(await read(id))]);
    await refused(await start("planner", id), refusal(id), await total());
    assert.equal(await t.startTask(id, (await task(id)).state), true);
    await fail(id);
    assert.equal((await start("planner", id)).code, 0);
  }
});

test("a card that the user moved from the backlog to To do can be started", async () => {
  await make();
  await t.moveTask(1, "backlog", "todo");
  assert.equal((await start("planner", 1)).code, 0);
});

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

test("two starts at the same time never pass the limit", async () => {
  await fill(12);
  for (let id = 1; id <= 7; id += 1) await start("planner", id);
  const versions = await Promise.all([8, 9, 10, 11, 12].map(read));
  const results = await Promise.all([8, 9, 10, 11, 12].map((id, index) => start("planner", id, versions[index])));
  assert.deepEqual(results.map(({ code }) => code).toSorted(), [0, 1, 1, 1, 1]);
  assert.equal(await runs(), 8);
});

test("the 21st start of the day is refused without open cards, retries count, and the attempts of the app don't", async () => {
  await fill(21);
  for (let id = 1; id <= 18; id += 1) {
    await start("planner", id);
    await end(id);
  }
  await start("planner", 19);
  await send(19);
  assert.equal(await t.returnToBot(await lastRun(19), "Half", "The check failed"), true);
  await fail(19);
  assert.equal((await start("planner", 19)).code, 0);
  await end(19);
  const refusal = "You already started 20 cards today, and 20 is the most for one day. Start this one tomorrow, or ask the user to start it.";
  await refused(await start("planner", 20), refusal, await total());
  await t.deleteTask(1);
  await refused(await start("planner", 20), refusal, await total());
  assert.equal((await start("writer", 20)).code, 0);
  assert.equal(await t.startTask(21, "backlog"), true);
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

test("the card of a bot that no longer exists is not started", async () => {
  await make();
  await query`update tasks set bot = 'ghost'`;
  await refused(await start("planner", 1), "The bot of card 1, ghost, no longer exists. Give the card to another bot first.", await total());
});

test("with everything paused the card is started, the command says so, and it is sent only after", async () => {
  await make();
  await pauseAll();
  assert.match((await start("planner", 1)).stdout, / Everything is paused now, so it goes out when the user continues\.\n$/);
  await courier.advance();
  assert.deepEqual(sent(), []);
  await continueAll();
  await courier.advance();
  assert.equal(sent().length, 1);
});

test("the command says when the task waits for the layout or for other cards", async () => {
  await fill(3);
  showLayout("work");
  assert.match((await start("planner", 1)).stdout, / Herdr is in another layout now\. The task goes out only when the user opens the bots layout\.\n$/);
  showLayout(null);
  assert.match((await start("planner", 2)).stdout, / This command could not see which layout Herdr shows\. The task goes out only while it shows the bots layout\.\n$/);
  showLayout("bots");
  await query`insert into task_needs (task, needs) values (3, 1), (3, 2)`;
  assert.match((await start("planner", 3)).stdout, / It waits for other cards first: 1, 2\.\n$/);
});

test("only a bot starts with the command, and a failure in the middle leaves nothing behind", async () => {
  await make();
  assert.match((await start("nobody", 1)).stderr, /^Only a bot can change the board/);
  await query`create trigger broken before update on tasks begin select raise(abort, 'disk'); end`;
  const before = await total();
  assert.equal((await start("planner", 1)).code, 1);
  assert.deepEqual([await total(), await runs(), (await query`select count(*) as starts from bot_starts`)[0].starts], [before, 0, 0]);
});
