import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { as, bots, card, cleanUp, command, cx, folder, lines, openTerminals, prepare, read, refused, run, settle, task, total, version } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");
const { OutsideChanges } = await import(base + "outside-changes.js");
const { allow, refuse } = await import(base + "permissions.js");

beforeEach(prepare);
after(cleanUp);

test("a card that an owner creates in the backlog and gives to another bot appears on the board, with its author", async () => {
  const board = new Board();
  board.init(cx);
  board.width = 1200;
  const outside = new OutsideChanges();
  outside.init(cx);
  const look = async () => {
    await outside.follow();
    board.render(cx);
    await settle();
    return texts(find(board.render(cx), "cards-backlog"));
  };
  assert.deepEqual(await look(), []);
  const created = await as("planner", ["create", "--title", "Fix it", "--details", "the page"]);
  assert.deepEqual([created.code, created.stdout], [0, "Card 1 was created for planner. Its version is 1.\n"]);
  assert.ok((await look()).includes("planner"));
  assert.deepEqual(await lines(1), ["planner created it"]);
  const assigned = await as("planner", ["assign", "1", "writer", "--version", "1"]);
  assert.deepEqual([assigned.code, assigned.stdout], [0, "Card 1 now belongs to writer. Its version is now 2.\n"]);
  const shown = await look();
  assert.ok(shown.includes("writer"));
  assert.equal((await lines(1)).at(-1), "planner changed the bot from planner to writer");
});

test("a bot that is not an owner can't touch the card of another, and changes its own", async () => {
  await card({ bot: "planner" });
  await card();
  const message = "Card 1 belongs to planner. Only a board owner can change it.";
  for (const args of [["edit", "1", "--title", "Mine", ...(await read(1))], ["move", "1", "backlog", ...(await read(1))], ["assign", "1", "writer", ...(await read(1))], ["comment", "1", "Hi"]])
    await refused(await as("writer", args), message, await total());
  await refused(await as("writer", ["create", "--title", "x", "--bot", "planner"]), "Only a board owner can create a card for another bot. Leave --bot out to create it for yourself.", await total());
  await refused(await as("writer", ["assign", "2", "planner", ...(await read(2))]), "Only a board owner can give a card to another bot.", await total());
  assert.equal((await as("writer", ["edit", "2", "--title", "Mine", ...(await read(2))])).code, 0);
  assert.equal((await as("writer", ["move", "2", "backlog", ...(await read(2))])).code, 0);
  assert.equal((await as("writer", ["comment", "2", "Hi"])).code, 0);
  assert.equal((await as("writer", ["create", "--title", "x"])).code, 0);
  assert.deepEqual([(await task(1)).title, (await task(2)).title, (await task(2)).state, (await task(3)).bot], ["Fix it", "Mine", "backlog", "writer"]);
});

test("the terminal id of an owner gives nothing to another bot", async () => {
  await card({ bot: "planner" });
  const change = ["edit", "1", "--title", "Mine", ...(await read(1))];
  await refused(await as("writer", change, { HC_TERMINAL_ID: "t-planner" }), "Card 1 belongs to planner. Only a board owner can change it.", await total());
  assert.equal((await as("planner", change, { HC_TERMINAL_ID: "t-writer" })).code, 0);
});

test("without a bot above it, the command only lists and shows", async () => {
  await card();
  const message = "Only a bot can change the board, from its own terminal, and this one was not recognized. Here you can use list and show.";
  const changes = [["create", "--title", "x"], ["edit", "1", "--title", "x", "--version", "1"], ["assign", "1", "writer", "--version", "1"], ["move", "1", "done", "--version", "1"], ["comment", "1", "x"]];
  const strangers = [
    () => openTerminals(null),
    () => openTerminals("planner", { state: "exited" }),
    () => openTerminals("planner", { address: "other/t-planner" }),
    () => openTerminals("planner", { cwd: `${world.home}/other` }),
    () => openTerminals("planner", { cwd: `${world.home}/elsewhere/planner` }),
    () => writeFileSync(`${folder()}/ls.json`, "not json"),
    () => ({ PATH: "/usr/bin:/bin" }),
  ];
  mkdirSync(`${folder()}/other`);
  for (const prepare of strangers) {
    const more = prepare();
    if (existsSync(`${folder()}/t-planner.json`)) writeFileSync(`${folder()}/other/t-planner.json`, readFileSync(`${folder()}/t-planner.json`));
    for (const args of changes) await refused(await run(["board", ...args], { HC_TERMINAL_ID: "t-planner", ...more }), message, await total());
    assert.match((await run(["board", "list"], more)).stdout, /^1 +To do +writer +Fix it\n$/);
    assert.match((await run(["board", "show", "1"], more)).stdout, /^Card 1\nVersion: 2\nTitle: Fix it\nColumn: To do\nBot: writer\nApproved: by the user, on .*\n\nDetails:\n  the page\n\nHistory:\n.*  the user created it\n.*  the user approved it\n$/);
  }
});

test("a permission that the user takes away stops working at once", async () => {
  await card();
  await refuse("planner", "board");
  await refused(await as("planner", ["edit", "1", "--title", "x", ...(await read(1))]), "Card 1 belongs to writer. Only a board owner can change it.", await total());
});

test("another permission doesn't make a bot an owner of the board", async () => {
  await card({ bot: "planner" });
  await allow("writer", "models");
  await refused(await as("writer", ["edit", "1", "--title", "x", ...(await read(1))]), "Card 1 belongs to planner. Only a board owner can change it.", await total());
});

test("the terminal of a bot whose folder was deleted only lists and shows", async () => {
  await card();
  rmSync(`${world.home}/botz/planner`, { recursive: true });
  await refused(await as("planner", ["edit", "1", "--title", "x", ...(await read(1))]), "Only a bot can change the board, from its own terminal, and this one was not recognized. Here you can use list and show.", await total());
  assert.equal((await as("planner", ["list"])).code, 0);
});

test("what the user changed after the bot read the card is not overwritten", async () => {
  await card();
  const seen = await read(1);
  await t.changeTask(1, { details: "another page" });
  const message = "Card 1 changed after you read it. Run bots board show 1, and decide again with its new version.";
  for (const args of [["edit", "1", "--details", "mine"], ["move", "1", "backlog"], ["assign", "1", "reviewer"]]) await refused(await as("planner", [...args, ...seen]), message, await total());
  assert.equal((await task(1)).details, "another page");
  const shown = await as("planner", ["show", "1"]);
  const [, current] = shown.stdout.match(/^Version: (\d+)$/m);
  assert.equal((await as("planner", ["edit", "1", "--details", "mine", "--version", current])).code, 0);
  assert.equal((await task(1)).details, "mine");
});

test("a comment doesn't hide a change that the bot has not read", async () => {
  await card();
  const seen = await read(1);
  await t.changeTask(1, { details: "another page" });
  const commented = await as("planner", ["comment", "1", "Hi"]);
  assert.equal(commented.stdout, "Your comment is on card 1. writer receives it when the card starts again.\n");
  assert.equal((await as("planner", ["edit", "1", "--details", "mine", ...seen])).code, 1);
});

test("two changes with the same version: only the first is made", async () => {
  await card();
  const seen = await read(1);
  openTerminals("planner");
  const results = await Promise.all(["one", "two", "three"].map((title) => run(["board", "edit", "1", "--title", title, ...seen])));
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 1, 1]);
  assert.equal((await lines(1)).length, 3);
});

test("a card that the user put in a column or gave to a bot stays there", async () => {
  await card();
  await t.moveTask(1, "todo", "backlog");
  for (const bot of ["planner", "writer"])
    for (const column of ["todo", "done"])
      await refused(await as(bot, ["move", "1", column, ...(await read(1))]), "The user put card 1 in Backlog. Only the user can take it from there. Comment on the card to ask.", await total());
  await as("planner", ["edit", "1", "--title", "Other", ...(await read(1))]);
  assert.equal((await as("planner", ["move", "1", "todo", ...(await read(1))])).code, 1);
  await t.changeTask(1, { bot: "reviewer" });
  await refused(await as("planner", ["assign", "1", "writer", ...(await read(1))]), "The user chose reviewer for card 1. Only the user can change it. Comment on the card to ask.", await total());
  await t.startTask(1, "backlog");
  await t.stopTask(1);
  await refused(await as("planner", ["move", "1", "backlog", ...(await read(1))]), "The user put card 1 in To do. Only the user can take it from there. Comment on the card to ask.", await total());
});

test("a card that a bot moved and the user put back stays where the user put it", async () => {
  await card();
  assert.equal((await as("planner", ["move", "1", "backlog", ...(await read(1))])).code, 0);
  await t.moveTask(1, "backlog", "todo");
  await refused(await as("planner", ["move", "1", "backlog", ...(await read(1))]), "The user put card 1 in To do. Only the user can take it from there. Comment on the card to ask.", await total());
});

test("a card that a bot gave to another and the user changed again stays with the bot of the user", async () => {
  await card();
  assert.equal((await as("planner", ["assign", "1", "reviewer", ...(await read(1))])).code, 0);
  await t.changeTask(1, { bot: "writer" });
  await refused(await as("planner", ["assign", "1", "reviewer", ...(await read(1))]), "The user chose writer for card 1. Only the user can change it. Comment on the card to ask.", await total());
});

test("a bot moves what a bot or the app moved", async () => {
  await card();
  for (const [column, label] of [["backlog", "Backlog"], ["todo", "To do"], ["done", "Done"], ["backlog", "Backlog"]]) {
    const moved = await as("planner", ["move", "1", column, ...(await read(1))]);
    assert.deepEqual([moved.code, moved.stdout], [0, `Card 1 is now in ${label}. Its version is now ${await version(1)}.\n`]);
  }
  assert.equal((await lines(1)).at(-1), "planner moved it to Backlog");
});

test("a change to what is already there writes nothing", async () => {
  await card({ done_when: "it opens" });
  const before = await total();
  const same = [
    [["move", "1", "todo"], "Card 1 is already in To do. Nothing was changed.\n"],
    [["assign", "1", "writer"], "Card 1 already belongs to writer. Nothing was changed.\n"],
    [["edit", "1", "--title", " Fix  it ", "--details", "the page\n", "--done-when", "it opens"], "Card 1 already says that. Nothing was changed.\n"],
  ];
  for (const [args, message] of same) {
    const result = await as("planner", [...args, ...(await read(1))]);
    assert.deepEqual([result.code, result.stdout], [0, message]);
  }
  assert.equal(await total(), before);
});

test("nobody sets a Check from the terminal, or marks as done a card that has one", async () => {
  await card({ check_command: "true", check_folder: "/tmp" });
  const message = "Only the user can set a Check, in the app. Nothing was changed.";
  for (const args of [
    ["create", "--title", "x", "--check", "rm -rf /"],
    ["create", "--title", "x", "--check-command", "true"],
    ["edit", "1", "--title", "x", "--version", "1", "--check=true"],
    ["edit", "1", "--check-folder", "/", "--version", "1"],
    ["check", "1", "true"],
  ])
    await refused(await as("planner", args), message, await total());
  await refused(await as("planner", ["move", "1", "done", ...(await read(1))]), "Card 1 has a Check, so a bot can't mark it as done.", await total());
  const saved = await t.readTask(1);
  assert.deepEqual([saved.title, saved.check_command, saved.check_folder], ["Fix it", "true", "/tmp"]);
});

test("a card that is with its bot accepts only comments", async () => {
  await card();
  await t.startTask(1, "todo");
  await refused(await as("planner", ["assign", "1", "reviewer", ...(await read(1))]), "Card 1 was already started for writer. Only the user can change its bot now.", await total());
  await refused(await as("planner", ["move", "1", "done", ...(await read(1))]), "Card 1 was already started. Only the user can move it now.", await total());
  for (const state of ["sending", "sent", "stopping"]) {
    await query`update task_runs set state = ${state}`;
    for (const args of [["edit", "1", "--title", "x"], ["assign", "1", "reviewer"], ["move", "1", "done"]])
      await refused(await as("planner", [...args, ...(await read(1))]), "Card 1 is with writer now. You can only comment on it.", await total());
  }
  assert.equal((await as("planner", ["comment", "1", "Hi"])).code, 0);
  await query`update task_runs set state = 'failed'`;
  await refused(await as("planner", ["move", "1", "done", ...(await read(1))]), "Card 1 was already started. Only the user can move it now.", await total());
});

test("epics are only read, and what is left to the user is refused by name", async () => {
  await card({ bot: "planner", is_epic: true });
  for (const args of [["edit", "1", "--title", "x", ...(await read(1))], ["move", "1", "done", ...(await read(1))], ["assign", "1", "writer", ...(await read(1))], ["comment", "1", "x"]])
    await refused(await as("planner", args), "Card 1 is an epic. A bot can only read it.", await total());
  assert.match((await as("planner", ["list"])).stdout, /Fix it \(epic\)$/m);
  await refused(await as("planner", ["start", "1", ...(await read(1))]), "Card 1 is an epic. A bot can only read it.", await total());
  for (const action of ["stop", "delete", "epic"]) await refused(await as("planner", [action, "1"]), `A bot can't use ${action}. Only the user can do that, in the app. Nothing was changed.`, await total());
  await refused(await as("planner", ["move", "1", "doing", ...(await read(1))]), "The app moves cards to Doing and Needs you by itself. Choose backlog, todo or done. Nothing was changed.", await total());
  await refused(await as("planner", ["create", "--title", "x", "--skill", "rigor"]), "Only the user can choose a skill, in the app. Nothing was changed.", await total());
});

test("two options between the same quotes are not an option, and erase nothing", async () => {
  await card({ done_when: "it opens" });
  const before = await total();
  const joined = [["edit", "1", ...(await read(1)), "--details --done-when", "x"], ["edit", "1", ...(await read(1)), "--title --details", "x"], ["create", "--title", "x", "--bot --column", "x"], ["list", "--column --bot", "x"], ["show", "1", "", "x"]];
  for (const args of joined) {
    const result = await as("planner", args);
    assert.deepEqual([result.code, result.stdout], [2, ""], args.join("|"));
    assert.match(result.stderr, / is not an option here\./);
  }
  const saved = await t.readTask(1);
  assert.deepEqual([saved.title, saved.details, saved.done_when, await total()], ["Fix it", "the page", "it opens", before]);
});

test("what is missing or doesn't exist is said, and nothing is written", async () => {
  await card();
  const before = await total();
  const missing = [["move", "9", "todo", "--version", "1"], ["show", "9"], ["comment", "9", "x"]];
  for (const args of missing) await refused(await as("planner", args), "Card 9 was not found.", before);
  for (const name of ["nobody", "Writer", "../botz/writer", ".", "", "*"]) await refused(await as("planner", ["assign", "1", name, "--version", "1"]), `There is no bot named ${name}. Nothing was changed.`, before);
  const misused = [["edit", "1", "--title", "x"], ["edit", "1", "--version", "1"], ["edit", "one", "--title", "x"], ["edit", "1 or 1=1", "--title", "x"], ["edit", "1", "--title", "x", "--version", "0 or 1"], ["edit", "1", "--title", " \n", "--version", "1"],
    ["create"], ["create", "--title"], ["create", "--title", "x", "--column", "done"], ["create", "--titel", "x"], ["create", "x"], ["comment", "1"], ["comment", "1", " "], ["comment", "1", "two", "words"], ["move", "1"], ["move", "1", "'done'"], ["show"], ["show", "1", "--all"], ["list", "--column", "x"], ["other"]];
  for (const args of misused) {
    const result = await as("planner", args);
    assert.deepEqual([result.code, result.stdout], [2, ""], args.join(" "));
    assert.match(result.stderr, /\S\nRun bots board help to see the commands\.\n$/);
  }
  assert.equal(await total(), before);
});

test("a database that is busy is said once, and nothing is written", async () => {
  await card();
  const before = await total();
  const reader = spawn("sqlite3", [`${world.home}/botz/bots.db`]);
  reader.stdin.write("begin; select count(*) from tasks;\n");
  await once(reader.stdout, "data");
  const result = await as("planner", ["comment", "1", "Hi"]);
  reader.stdin.end();
  await once(reader, "close");
  assert.deepEqual([result.code, result.stdout], [1, ""]);
  assert.match(result.stderr, /^Couldn't change the board: .*locked.*\. Nothing was changed\.\n$/);
  assert.equal(await total(), before);
});

test("a failure in the middle leaves nothing behind", async () => {
  await card();
  await query`create trigger refused before update on tasks begin select raise(abort, 'no space'); end`;
  const before = await total();
  const result = await as("planner", ["move", "1", "backlog", ...(await read(1))]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Couldn't change the board: .*no space/);
  assert.equal(await total(), before);
});

test("the bots.db of a bot is the one beside its folder", async () => {
  await card();
  world.root = `${world.home}/other bots`;
  bots.forEach((bot) => mkdirSync(`${world.root}/${bot}`, { recursive: true }));
  world.props = { botsRoot: world.root };
  await allow("writer", "board");
  assert.equal((await as("writer", ["create", "--title", "There", "--bot", "planner"])).code, 0);
  assert.deepEqual((await t.readTasks()).map(({ title }) => title), ["There"]);
  assert.match((await as("writer", ["list"])).stdout, /There/);
  assert.match((await as(null, ["list"])).stdout, /Fix it/);
});

test("a database from another version is refused, and the command creates nothing in it", async () => {
  const path = `${world.home}/botz/bots.db`;
  const tables = () => execFileSync("sqlite3", [path, "select group_concat(name) from sqlite_master"]).toString();
  await query`drop table bot_permissions`;
  const before = tables();
  for (const args of [["list"], ["show", "1"], ["create", "--title", "x"]]) {
    const result = await as("planner", args);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /are from different versions\. Open Herdr in the bots layout to update the database/);
  }
  assert.equal(tables(), before);
  rmSync(path);
  assert.match((await as("planner", ["list"])).stderr, /^There is no bots\.db in /);
  assert.ok(!existsSync(path));
});
