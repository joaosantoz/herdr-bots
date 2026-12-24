import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { promisify } from "node:util";
import { as, card, cleanUp, cx, prepare, read, refused, settle, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const d = await import(base + "delegations.js");
const { numberOldCards, readPrefix, savePrefix } = await import(base + "card-keys.js");
const { KeySettings } = await import(base + "key-settings.js");
const { promptFor } = await import(base + "task-courier.js");
const { Board } = await import(base + "board.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { boardFor, cardFor } = await import(base + "phone-views.js");
const { Inbox } = await import(base + "inbox.js");
const { epicsRow } = await import(base + "epics-row.js");
const { RoomCourier } = await import(base + "courier.js");
const { searchMessages } = await import(base + "search.js");

beforeEach(prepare);
after(cleanUp);

const path = () => `${world.home}/botz/bots.db`;
const program = (...statements) => execFileSync("sqlite3", ["-cmd", ".timeout 5000", path(), ...statements]).toString();
const ways = { "inside Node": false, "with the sqlite3 program": true };

function testBoth(name, work) {
  for (const [way, usesProgram] of Object.entries(ways)) {
    test(`${name}, ${way}`, async () => {
      world.usesProgram = usesProgram;
      try {
        await work();
      } finally {
        world.usesProgram = false;
      }
    });
  }
}

const keys = async () => (await query`select key from card_keys order by task`).map(({ key }) => key);
const numbers = () => query`select task, number from card_keys order by task`;
const apart = async () => {
  await card({ title: "First" });
  await card({ title: "Second" });
  await card({ title: "Third" });
  await query`update card_numbers set number = number + 100`;
  await query`update card_numbers set number = task - 1 where task > 1`;
  await query`update card_counts set last = 101, prefix = 'GUILD'`;
};

function oldDatabase(count) {
  rmSync(path(), { force: true });
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  program(old, `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${count}) insert into tasks (title, details, bot, state) select 'Card ' || i, '', 'writer', 'todo' from n`, "delete from tasks where id = 2");
}

testBoth("a new board with a prefix starts at 1, and the number of a deleted card never comes back", async () => {
  await savePrefix("GUILD");
  await card();
  await card();
  assert.deepEqual(await keys(), ["GUILD-1", "GUILD-2"]);
  await t.deleteTask(2);
  await card();
  assert.deepEqual(await keys(), ["GUILD-1", "GUILD-3"]);
  await refused(await as("planner", ["show", "GUILD-2"]), "Card GUILD-2 was not found.", await total());
});

test("without a prefix there is no key, and the app writes none by itself", async () => {
  await card();
  assert.equal(await readPrefix(), "");
  assert.equal((await task(1)).key, null);
  assert.match((await as("planner", ["show", "1"])).stdout, /^Card 1\n/);
  await refused(await as("planner", ["comment", "GUILD-1", "x"]), "The cards have no prefix, so GUILD-1 is not a card. Use only the number, such as 1. Nothing was changed.", await total());
});

testBoth("the cards of an old database get the number of their id, also twice at the same time", async () => {
  oldDatabase(5);
  await query`select 1`;
  const seen = await numbers();
  assert.deepEqual(seen.map(({ task, number }) => [task, number]), [[1, 1], [3, 3], [4, 4], [5, 5]]);
  await card({ title: "During" });
  await Promise.all([numberOldCards(), numberOldCards(), numberOldCards()]);
  await numberOldCards();
  assert.deepEqual(await query`select task, number from card_numbers order by task`, [...seen, { task: 6, number: 6 }]);
});

testBoth("a numbering that stops in the middle leaves nothing behind, and the next one ends it", async () => {
  oldDatabase(5);
  await query`create trigger stopped before insert on card_numbers when new.task = 4 begin select raise(abort, 'stopped'); end`;
  await assert.rejects(numberOldCards(), /stopped/);
  assert.deepEqual(await query`select * from card_numbers`, []);
  await query`drop trigger stopped`;
  await numberOldCards();
  assert.deepEqual(await query`select task, number from card_numbers order by task`, [1, 3, 4, 5].map((id) => ({ task: id, number: id })));
});

testBoth("cards created at the same time by the app and by bots never share a number", async () => {
  const create = () => promisify(execFile)("sqlite3", ["-cmd", ".timeout 10000", path(), "insert into tasks (title, details, bot, state) values ('x', '', 'writer', 'todo')"]);
  await Promise.all([...Array.from({ length: 8 }, () => card()), ...Array.from({ length: 8 }, create), as("planner", ["create", "--title", "x"])]);
  const all = (await numbers()).map(({ number }) => number);
  assert.deepEqual([all.length, new Set(all).size, Math.max(...all)], [17, 17, 17]);
});

testBoth("the trigger doesn't change last_insert_rowid and changes, in the app and in the sqlite3 program", async () => {
  await apart();
  const [seen] = await query`insert into tasks (title, details, bot, state) values ('x', '', 'writer', 'todo'); select last_insert_rowid() as id, changes() as changed`;
  assert.deepEqual(seen, { id: 4, changed: 1 });
  assert.equal(program("insert into tasks (title, details, bot, state) values ('x', '', 'writer', 'todo')", "select last_insert_rowid(), changes()"), "5|1\n");
  await t.createTask({ title: "Mine", details: "", bot: "writer", skill: "review", done_when: "it opens" });
  const mine = await t.readTask(6);
  assert.deepEqual([mine.title, mine.skill, mine.done_when, mine.key], ["Mine", "review", "it opens", "GUILD-104"]);
  assert.match((await as("planner", ["create", "--title", "Bot", "--done-when", "it closes"])).stdout, /^Card GUILD-105 was created for planner\./);
  assert.deepEqual([(await t.readTask(7)).title, (await t.readTask(7)).done_when], ["Bot", "it closes"]);
});

testBoth("the version of before can use the database, and every card keeps its number", async () => {
  await apart();
  program("insert into tasks (title, details, bot, state) values ('By the old one', '', 'writer', 'todo')", "update tasks set title = 'Edited' where id = 1", "delete from tasks where id = 2");
  await numberOldCards();
  assert.deepEqual(await query`select task, key from card_keys order by task`, [{ task: 1, key: "GUILD-101" }, { task: 3, key: "GUILD-2" }, { task: 4, key: "GUILD-102" }]);
  assert.deepEqual(await query`select * from card_numbers where task = 2`, []);
});

test("in every command a number is the one of the key, never the id", async () => {
  await apart();
  const titles = async () => (await query`select id, title, bot, state from tasks order by id`).map((row) => Object.values(row).join(" "));
  assert.match((await as("planner", ["show", "1"])).stdout, /^Card GUILD-1\n.*\nTitle: Second\n/);
  assert.match((await as("planner", ["show", "guild-101"])).stdout, /^Card GUILD-101\n.*\nTitle: First\n/);
  assert.match((await as("planner", ["list"])).stdout, /^GUILD-2 +To do +writer +Third\nGUILD-1 +To do +writer +Second\nGUILD-101 +To do +writer +First\n$/);
  assert.match((await as("planner", ["edit", "1", "--title", "Edited", ...(await read(2))])).stdout, /^Card GUILD-1 was changed\./);
  assert.match((await as("planner", ["assign", "GUILD-2", "reviewer", ...(await read(3))])).stdout, /^Card GUILD-2 now belongs to reviewer\./);
  assert.match((await as("planner", ["order", "101", "before", "GUILD-2", ...(await read(1))])).stdout, /^Card GUILD-101 is now number 1 in To do\./);
  assert.match((await as("planner", ["move", "2", "backlog", ...(await read(3))])).stdout, /^Card GUILD-2 is now in Backlog\./);
  assert.match((await as("planner", ["comment", "1", "Hi"])).stdout, /^Your comment is on card GUILD-1\./);
  assert.match((await as("planner", ["start", "1", ...(await read(2))])).stdout, /^Card GUILD-1 was started for writer, as task 1\./);
  assert.deepEqual(await titles(), ["1 First writer todo", "2 Edited writer doing", "3 Third reviewer backlog"]);
  assert.deepEqual((await query`select task from task_changes where field = 'comment'`), [{ task: 2 }]);
  await refused(await as("planner", ["show", "3"]), "Card 3 was not found.", await total());
});

test("the messages name the other cards by their keys", async () => {
  await apart();
  await t.placeTask(3, "todo", "todo", "before", 2);
  await refused(await as("planner", ["order", "101", "first", ...(await read(1))]), "Card GUILD-101 would pass card GUILD-2, and the user chose the place of that one. Only the user can do that. Comment on the card to ask.", await total());
  for (let index = 0; index < 8; index += 1) await card({ title: `More ${index}` });
  for (let id = 4; id < 12; id += 1) await as("planner", ["start", String(id + 98), ...(await read(id))]);
  assert.match((await as("planner", ["start", "101", ...(await read(1))])).stderr, /^You started 8 cards that are still open: GUILD-102, GUILD-103, .*GUILD-109\./);
});

test("another prefix is refused with the reason, and a wrong key is a misuse", async () => {
  await apart();
  const before = await total();
  await refused(await as("planner", ["comment", "AGENTS-1", "x"]), "The prefix of the cards is GUILD, so AGENTS-1 is not a card. Nothing was changed.", before);
  await refused(await as("planner", ["order", "1", "after", "AGENTS-2", ...(await read(2))]), "The prefix of the cards is GUILD, so AGENTS-2 is not a card. Nothing was changed.", before);
  for (const wrong of ["-1", "GUILD-", "GUILD-x", "A-B-1", "GUILD 1", "9A-1", "GUILD-1 or 1"]) assert.equal((await as("planner", ["show", wrong])).code, 2, wrong);
});

test("the message of a task has the key and the title of its pull request, and confirm keeps the number of the task", async () => {
  await apart();
  await t.startTask(2, "todo");
  const request = await t.claimRun({ id: 1, bot: "writer" });
  const message = promptFor({ id: 1, bot: "writer" }, request);
  assert.match(message, /^\[task #1\] Second\n/);
  assert.match(message, /where its card is GUILD-1\./);
  assert.ok(message.includes("(If you open a pull request for this card, its title is `GUILD-1 - title in English`.)"));
  const confirmed = await as("writer", ["confirm", "1"]);
  assert.match(confirmed.stdout, /^Confirmed\. Task 1 [\s\S]*\nCard: GUILD-1\n/);
  assert.match((await as("writer", ["confirm", "101"])).stderr, /There is no task 101 on the board/);
  await savePrefix("");
  const plain = promptFor({ id: 1, bot: "writer" }, { ...request, card: "1", key: null });
  assert.match(plain, /where its card is number 1\./);
  assert.doesNotMatch(plain, /pull request/);
});

test("the tasks of an approved plan get keys in the order of the plan", async () => {
  await savePrefix("GUILD");
  await t.createTask({ title: "Epic", details: "", bot: "planner", is_epic: true });
  await query`insert into delegations (id, task, state) values (1, 1, 'plan')`;
  await query`insert into task_runs (id, task, bot, state, comment, reply) values (1, 1, 'planner', 'planned', '', '')`;
  await query`insert into delegation_runs (run, delegation, purpose) values (1, 1, 'plan')`;
  await query`insert into bot_profiles (bot, reports_to) values ('writer', 'planner'), ('reviewer', 'planner')`;
  const part = (bot, title) => ({ bot, title, details: "", done_when: "", skill: "", waits_for: [] });
  await d.approvePlan({ delegation: 1, bot: "planner", skill: "" }, [part("writer", "One"), part("reviewer", "Two")]);
  assert.deepEqual((await query`select title, key from card_keys join tasks on tasks.id = task order by number`).map(Object.values), [["Epic", "GUILD-1"], ["One", "GUILD-2"], ["Two", "GUILD-3"]]);
});

test("the board, the window and the phone show the key", async () => {
  await apart();
  const board = new Board();
  board.init(cx);
  board.width = 1200;
  board.follow(cx);
  await settle();
  assert.ok(texts(find(board.render(cx), "task-2")).includes("GUILD-1"));
  world.props = { ...world.props, part: "task", task: 2 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  assert.ok(texts(dialog.render(cx)).includes("GUILD-1 · Second"));
  const tasks = await t.readTasks();
  assert.deepEqual(boardFor(tasks).columns.find(({ id }) => id === "todo").cards.map(({ key }) => key), ["GUILD-2", "GUILD-1", "GUILD-101"]);
  assert.equal(cardFor(tasks[0], await t.readTask(3)).key, "GUILD-2");
});

testBoth("the search finds the card of the key first, and then the ones that only contain it", async () => {
  await savePrefix("GUILD");
  for (let index = 1; index <= 12; index += 1) await card({ title: index === 12 ? "Look at GUILD-1" : `Card ${index}` });
  const found = await searchMessages(["guild-1"], []);
  assert.deepEqual([found[0].key, found[0].name, found.length], [1, "GUILD-1 · Card 1", 4]);
  assert.equal(found[0].hits[0].inRequest, false);
});

test("the prefix is checked and saved in capital letters, with a notice about the old pull requests", async () => {
  await card();
  const settings = new KeySettings();
  settings.init(cx);
  await settle();
  const shown = () => texts(settings.render()).join("\n");
  for (const wrong of ["G", "1AB", "TOO-LONG", "ABCDEFGHIJK", "AÇÃO", "ß1", "ſa"]) {
    settings.prefix.type(wrong, cx);
    assert.match(shown(), /Use 2 to 10 letters and numbers/, wrong);
    assert.equal(find(settings.render(), "save-prefix"), null, wrong);
    await assert.rejects(savePrefix(wrong), /Use 2 to 10/);
  }
  settings.prefix.type(" guild ", cx);
  press(settings.render(), "save-prefix", cx);
  await settle();
  assert.deepEqual([await readPrefix(), await keys()], ["GUILD", ["GUILD-1"]]);
  assert.doesNotMatch(shown(), /Pull requests that already use/);
  settings.prefix.type("TEAM", cx);
  assert.match(shown(), /Pull requests that already use GUILD keep it/);
});

test("the notice to the bot that started a card names it by the key, not by the id", async () => {
  await apart();
  await as("planner", ["start", "1", ...(await read(2))]);
  await query`update task_runs set state = 'sent', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
  await t.finishRun(1, "x".repeat(2000));
  const courier = new RoomCourier();
  courier.init(cx);
  await courier.advance();
  const notice = world.hc.find(([name, , , address]) => name === "send" && address === "t-planner").at(-1);
  assert.match(notice, /Card GUILD-1 is done[\s\S]*`bots board show GUILD-1`/);
});

test("a card that waits for another names it by the key, in show and in start", async () => {
  await apart();
  await query`insert into task_needs (task, needs) values (2, 1), (2, 3)`;
  assert.match((await as("planner", ["show", "1"])).stdout, /\nWaits for: GUILD-101, GUILD-2\n/);
  assert.match((await as("planner", ["start", "1", ...(await read(2))])).stdout, / It waits for other cards first: GUILD-101, GUILD-2\./);
});

testBoth("an insert or replace in the cards keeps the prefix, the count and the numbers", async () => {
  await apart();
  const replace = (id) => query`insert or replace into tasks (id, title, details, bot, state) values (${String(id)}, 'Replaced', '', 'writer', 'todo')`;
  await replace(2);
  await replace(4);
  await card();
  assert.deepEqual(await keys(), ["GUILD-101", "GUILD-1", "GUILD-2", "GUILD-102", "GUILD-103"]);
});

test("the row of epics shows the key", async () => {
  await apart();
  const epic = { ...(await task(3)), is_epic: true, parts: 0 };
  const row = epicsRow([{ epic, lead: { name: "writer", agent: "claude" }, note: "", alert: false, buttons: [] }], null, () => {}, []);
  assert.ok(texts(row).includes("GUILD-2 · Third"));
});

test("the Inbox shows the key of a card that needs the user", async () => {
  await apart();
  await t.startTask(2, "todo");
  await query`update task_runs set state = 'failed', problem = 'Broke' where state = 'waiting'`;
  const inbox = new Inbox();
  inbox.init(cx, { follow: () => null, isUnknown: () => false });
  inbox.render(cx);
  await settle();
  assert.ok(texts(inbox.render(cx)).includes("GUILD-1"));
});
