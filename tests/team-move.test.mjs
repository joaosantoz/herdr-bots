import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { card, cleanUp, command, cx, openTerminals, prepare, run, settle, version } from "./support/command.mjs";
const { world } = await import("herdr");
const { press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { allow } = await import(base + "permissions.js");
const { claudeModels } = await import(base + "models.js");
const { saveModels } = await import(base + "model-lists.js");
const { addNote } = await import(base + "team-notes.js");
const { hasMoved, loadMove, setMoved } = await import(base + "team-move.js");
const { movedNotice } = await import(base + "team-move-view.js");
const { Preferences } = await import(base + "preferences.js");

const answer = "The team moved to another app. Here you can only read. Nothing was changed or sent. Use the command guild.\n";
const as = (caller, args) => {
  openTerminals(caller);
  return run(args);
};

async function everything() {
  const tables = await query`select name from sqlite_schema where type = 'table' and name <> 'team_moves' order by name`;
  return JSON.stringify(await Promise.all(tables.map(async ({ name }) => [name, await query([`select * from "${name}"`])])));
}

beforeEach(async () => {
  await prepare();
  for (const permission of ["board", "models", "profiles", "notes", "power", "approval"]) await allow("planner", permission);
  await saveModels("claude", claudeModels("  --effort <level>  Effort level (low, high)\n  --model <model>  Model, such as 'opus' or 'sonnet'\n  -n, --name <name>"));
  await card();
  await card();
  await addNote("The page is slow");
});
after(cleanUp);

const writing = async () => {
  const now = ["--version", String(await version(1))];
  const reason = ["--reason", "A test"];
  return [
    ["board", "create", "--title", "New"],
    ["board", "edit", "1", ...now, "--title", "Other"],
    ["board", "assign", "1", "reviewer", ...now],
    ["board", "move", "1", "todo", ...now],
    ["board", "order", "1", "last", ...now],
    ["board", "start", "1", ...now],
    ["board", "comment", "1", "Seen"],
    ["board", "approve", "1", ...now, ...reason],
    ["board", "approve", "1", ...now, "--user", ...reason],
    ["board", "unapprove", "1", ...now, ...reason],
    ["model", "change", "writer", "opus", ...reason],
    ["profile", "change", "writer", "--role", "Tests"],
    ["note", "edit", "1", "The page is fast"],
    ["note", "remove", "1"],
    ["note", "restore", "1"],
    ["message", "writer", "Hello"],
    ["start", "writer"],
    ["stop", "writer", ...reason],
  ];
};

test("after the move every command that writes is refused with code 1, and the database stays the same", async () => {
  const commands = await writing();
  await setMoved(true);
  const before = await everything();
  openTerminals("planner");
  const results = await Promise.all(commands.map((args) => run(args)));
  results.forEach(({ code, stdout, stderr }, index) => assert.deepEqual([commands[index].join(" "), code, stdout, stderr], [commands[index].join(" "), 1, "", answer]));
  assert.equal(await everything(), before);
});

test("a bot that the new app opened, with another name of terminal, hears about the move and never about hc send", async () => {
  const commands = [...await writing(), ["board", "comment", "999", "Seen"], ["board", "comment", "TEAM-1", "Seen"], ["board", "confirm", "1"], ["message", "nobody", "Hello"]];
  openTerminals("planner", { name: "bot-1a2b3c4d-1" });
  assert.match((await run(["message", "writer", "Hello"])).stderr, /was not recognized/);
  await setMoved(true);
  const before = await everything();
  const results = await Promise.all(commands.map((args) => run(args)));
  results.forEach(({ code, stdout, stderr }, index) => assert.deepEqual([commands[index].join(" "), code, stdout, stderr], [commands[index].join(" "), 1, "", answer]));
  assert.equal(await everything(), before);
});

test("no transaction of the command writes without looking at the move, except the two that only take back what waits", () => {
  const transactions = readFileSync(command, "utf8").split('"begin immediate"').slice(1).map((text) => text.slice(0, 160));
  const free = transactions.filter((text) => !text.startsWith(' "$only_before_move"'));
  assert.equal(transactions.length, 4);
  assert.deepEqual(free.map((text) => /create temp table found as select state from bot_messages|set state = 'dropped'/.test(text)), [true, true]);
});

test("after the move a bot still reads, and cancels a message that waits", async () => {
  await query`insert into bot_messages (sender, receiver, text) values ('planner', 'writer', 'Hello')`;
  await setMoved(true);
  openTerminals("planner");
  const reading = [["board", "list"], ["board", "show", "1"], ["model", "list", "writer"], ["profile", "list"], ["note", "list"], ["message", "list"], ["list"], ["help"]];
  const results = await Promise.all(reading.map((args) => run(args)));
  assert.deepEqual(results.map(({ code }) => code), reading.map(() => 0));
  assert.equal((await as("planner", ["message", "cancel", "1"])).stdout, "Message 1 was cancelled. It will not go out.\n");
});

test("Off brings the commands back, with the same permissions", async () => {
  await setMoved(true);
  await setMoved(false);
  assert.equal((await as("planner", ["board", "create", "--title", "New", "--bot", "writer"])).code, 0);
  assert.equal((await as("planner", ["message", "writer", "Hello"])).code, 3);
  assert.match((await as("writer", ["board", "create", "--title", "New", "--bot", "planner"])).stderr, /^Only a board owner/);
});

test("the settings turn it on, the list says so, and one click there takes it back", async () => {
  const settings = new Preferences();
  settings.init(cx);
  assert.deepEqual(movedNotice(), []);
  press(settings.render(), "team-moved-on", cx);
  await settle();
  while (!hasMoved()) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await query`select id from team_moves`).length, 1);
  const [notice] = movedNotice();
  assert.deepEqual(texts(notice), ["The team moved to another app. The bots command only reads here.", "Undo"]);
  press(notice, "undo-move", cx);
  await settle();
  assert.deepEqual([hasMoved(), await query`select id from team_moves`, movedNotice()], [false, [], []]);
});

test("the app remembers the move when it opens again", async () => {
  await query`insert into team_moves (id) values (1)`;
  assert.equal(hasMoved(), false);
  await loadMove();
  assert.equal(hasMoved(), true);
});
