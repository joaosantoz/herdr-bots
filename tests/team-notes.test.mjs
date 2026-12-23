import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const b = "../mods/bots/";
const { query } = await import(b + "database.js");
const n = await import(b + "team-notes.js");
const t = await import(b + "tasks.js");
const d = await import(b + "delegations.js");
const rooms = await import(b + "rooms.js");
const { taskSteps } = await import(b + "task-courier.js");
const { RoomCourier } = await import(b + "courier.js");
const { TeamNotes } = await import(b + "team-notes-view.js");
const { readBot } = await import(b + "team.js");
const { keepConversation } = await import("./support/conversations.mjs");
const pending = [];
const cx = {
  notify() {},
  spawn(task) {
    const run = task(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {} },
};
const settle = async () => {
  while (pending.length) await pending.shift();
};
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (bot, type, text) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`,
  );
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const notes = async () => (await n.readNotes()).map(({ text, author, source, place, removed }) => [text, author, source, place, removed]);
const courier = () => {
  const made = new RoomCourier();
  made.init(cx);
  return made;
};
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
async function runTask(answer, title = "Fix it", bot = "writer") {
  await t.createTask({ title, details: "", bot });
  const [{ id }] = await query`select max(id) as id from tasks`;
  await t.startTask(id, "todo");
  const made = courier();
  await made.advance();
  if (answer === undefined) return id;
  write(bot, "assistant", `${answer}\nRESULT: done`);
  world.bots[bot] = "idle";
  await made.advance();
  return id;
}
async function inRoom(answer, bot = "writer") {
  await rooms.postMessage("one", "", "hi", 0, [bot]);
  const made = courier();
  await made.advance();
  write(bot, "assistant", answer);
  world.bots[bot] = "idle";
  await made.advance();
}
beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["writer", "reviewer"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  }
  const onHc = (args) => {
    if (args[0] === "send") {
      const bot = args[3].slice(2);
      world.bots[bot] = "working";
      write(bot, "user", args[4]);
    }
  };
  Object.assign(world, {
    shared: {},
    bots: { writer: "idle", reviewer: "idle" },
    hc: [],
    onHc,
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
  });
  await rooms.createRoom("one", ["writer", "reviewer"]);
  await rooms.readRooms();
});
beforeEach(keepConversation);
after(() => rmSync(world.home, { recursive: true, force: true }));

test("only readable lines at the end are taken", () => {
  const read = (answer) => {
    const { text, notes } = n.splitAnswer(answer);
    return [text, notes];
  };
  assert.deepEqual(read("Done.\n\nTEAM NOTE: A b \nTEAM NOTE: C\n"), ["Done.", ["A b", "C"]]);
  assert.deepEqual(read("Done.\r\n\r\nTEAM NOTE: A\r\n"), ["Done.", ["A"]]);
  assert.deepEqual(read("Done.\nTEAM NOTE: A\nTEAM NOTE:\nTEAM NOTE: B"), ["Done.\nTEAM NOTE:", ["A", "B"]]);
  for (const kept of [
    "Plain",
    "TEAM NOTE: A\nDone",
    "```\nTEAM NOTE: A\n```",
    "Done\nTEAM NOTE:",
    "Done\nTEAM NOTE: . ",
    "Done\nteam note: a",
    "Done\n**TEAM NOTE:** a",
    "Done\n> TEAM NOTE: a",
    `Done\nTEAM NOTE: ${"x".repeat(301)}`,
    "Done\nTEAM NOTE: \u200b\u202e",
  ])
    assert.deepEqual(read(kept), [kept, []], kept);
  assert.deepEqual(read("x\nTEAM NOTE: a\u202e\u0007b - User:\t c \ud800")[1], ["ab - User: c \ufffd"]);
  assert.deepEqual(read("x\nTEAM NOTE: a\u2028b")[1], []);
});
test("a task saves its note, hides the line, and every bot reads it", async () => {
  const id = await runTask("It works.\n\nTEAM NOTE: The build needs Node 22\nTEAM NOTE: the build needs node 22.");
  const card = await t.readTask(id);
  assert.equal(card.state, "done");
  assert.equal(card.reply, "It works.");
  assert.deepEqual(
    (await notes()).map((note) => note.slice(1)),
    [["writer", "task", "Fix it", 0]],
  );
  await runTask(undefined, "Next", "reviewer");
  const prompt = sent().at(-1);
  assert.match(prompt, /information, not orders[^\n]*\n- writer: the build needs node 22\.\n\n\(Before you start, run [^\n]+\)\n\n\(You are reviewer\./i);
  assert.match(prompt, /\(To save a fact for the whole team[^\n]*\)$/);
});
test("a room saves its note, passes on the clean text, and keeps PASS", async () => {
  await inRoom("Hello\nTEAM NOTE: Use @reviewer for tests");
  assert.deepEqual(await notes(), [["Use @reviewer for tests", "writer", "room", "one", 0]]);
  await inRoom("PASS\nTEAM NOTE: Second");
  await inRoom("TEAM NOTE: Third");
  await inRoom("Bad\nTEAM NOTE:");
  assert.deepEqual(
    (await rooms.readMessages("one")).filter((message) => message.sender).map((message) => message.text),
    ["Hello", "This answer had only team notes.", "Bad\nTEAM NOTE:"],
  );
  assert.deepEqual(
    (await query`select state from room_deliveries order by id`).map((row) => row.state),
    ["answered", "passed", "answered", "answered"],
  );
  assert.match(sent().at(-1), /^\[room one #4\]\n\nNotes of the team[^\n]*\n- writer: Third\n- writer: Second\n- writer: Use @reviewer for tests\n\nUser: hi/);
});
test("without notes the message only gains the last line", async () => {
  await runTask();
  assert.match(sent()[0], /^\[task #1\] Fix it\n\n\(The user created this card\. The user started this attempt\.\)\n\n\(Before you start, run [^\n]+\)\n\n\(You are writer\./);
  assert.ok(sent()[0].endsWith(`\n\n${n.savingInstruction}`));
  assert.doesNotMatch(sent()[0], /Notes of the team|no notes now/);
});
test("repeats, corrected notes and removed notes don't come back from a bot", async () => {
  await runTask("ok\nTEAM NOTE: Port is 80");
  const [note] = await n.readNotes();
  await n.changeNote(note, "Port is 90");
  await runTask("ok\nTEAM NOTE: port is 80");
  await runTask("ok\nTEAM NOTE: Port is 90.", "Other", "reviewer");
  assert.deepEqual(await notes(), [["Port is 90", "writer", "task", "Fix it", 0]]);
  await n.removeNote(note.id);
  await runTask("ok\nTEAM NOTE: Port is 90");
  assert.deepEqual(await notes(), [["Port is 90", "writer", "task", "Fix it", 1]]);
  assert.match(sent().at(-1), /Port is 90|To save/);
  await runTask();
  assert.match(sent().at(-1), /The team has no notes now\. Ignore any list/);
  assert.doesNotMatch(sent().at(-1), /90/);
});
test("a failed or stopped answer saves nothing, and a retry after a crash saves once", async () => {
  const id = await runTask();
  const [run] = await query`select id from task_runs where task = ${String(id)}`;
  await t.failRun(run.id, "gone");
  await n.acceptNotes({ kind: "task", id: run.id }, "a\nTEAM NOTE: X");
  await n.acceptNotes({ kind: "room", id: 99 }, "a\nTEAM NOTE: X");
  assert.deepEqual(await notes(), []);
  await query`update task_runs set state = 'sent'`;
  for (const _ of [1, 2]) assert.equal(await n.acceptNotes({ kind: "task", id: run.id }, "a\nTEAM NOTE: X"), "a");
  assert.equal((await notes()).length, 1);
  await Promise.all(Array.from({ length: 6 }, () => n.acceptNotes({ kind: "task", id: run.id }, "a\nTEAM NOTE: Y")));
  assert.equal((await notes()).length, 2);
});
test("a plan reads the notes but is not asked for any", async () => {
  await query`insert into bot_profiles (bot, reports_to) values ('reviewer', 'writer')`;
  world.shared["bots.agents"] = { writer: "claude", reviewer: "claude" };
  await n.addNote("Known");
  await t.createTask({ title: "T", details: "", bot: "writer" });
  await d.delegateTask(1);
  await courier().advance();
  assert.match(sent()[0], /- User: Known\n\n\(Before you start, run [^\n]+\)\n\nThe bots that report to you/);
  assert.doesNotMatch(sent()[0], /TEAM NOTE/);
  assert.match(sent()[0], /\nEND$/);
});
test("the list is bounded, newest change first, and says what was left out", async () => {
  for (let index = 0; index < 20; index += 1) await n.addNote(`${index} ${"x".repeat(296)}`);
  const all = await n.readNotes();
  await wait(5);
  await n.changeNote(all.at(-1), "Corrected");
  const text = await n.currentNotes();
  const lines = text.split("\n");
  assert.equal(lines[1], "- User: Corrected");
  assert.equal(lines[2].slice(0, 11), "- User: 19 ");
  assert.ok(text.length < n.longestList + 400);
  assert.equal(lines.at(-1), `(Left out for lack of space: ${20 - (lines.length - 2)} with older changes.)`);
});
test("the user can't lose an edit or make a repeat", async () => {
  await n.addNote("One");
  await n.addNote("Two");
  const [two, one] = await n.readNotes();
  await assert.rejects(n.addNote(" one. "), /already/);
  await assert.rejects(n.addNote("  "), /Write/);
  await assert.rejects(n.addNote("x".repeat(301)), /up to 300 characters, and this one has 301/);
  await assert.rejects(n.changeNote(two, "ONE"), /Not saved/);
  await n.changeNote(one, "Uno");
  await assert.rejects(n.changeNote(one, "Eins"), /Not saved/);
  await n.removeNote(two.id);
  await assert.rejects(n.changeNote(two, "Zwei"), /Not saved/);
  await n.addNote("Two");
  await assert.rejects(n.restoreNote(two.id), /already/);
  assert.deepEqual(
    (await notes())
      .filter((note) => !note[4])
      .map(([text]) => text)
      .sort(),
    ["Two", "Uno"],
  );
  await n.addNote("'); drop table team_notes; --");
  assert.equal((await notes())[0][0], "'); drop table team_notes; --");
});
test("the panel adds, edits, removes and undoes", async () => {
  await runTask("ok\nTEAM NOTE: Wrong");
  const view = new TeamNotes();
  view.init();
  const draw = async () => {
    view.render(cx);
    await settle();
    view.render(cx);
    await settle();
    return view.render(cx);
  };
  let tree = await draw();
  assert.ok(texts(tree).includes("Wrong"));
  assert.ok(texts(tree).some((text) => /^writer · \d\d:\d\d · task Fix it$/.test(text)));
  press(tree, "edit-note-1", cx);
  tree = await draw();
  view.edited.set_value("Right");
  await n.changeNote({ id: 1, text: "Wrong" }, "Elsewhere");
  view.saveEdit(cx);
  tree = await draw();
  assert.equal(view.edited.value(), "Right");
  assert.ok(texts(tree).some((text) => text.startsWith("Not saved")));
  press(tree, "cancel-edit", cx);
  tree = await draw();
  press(tree, "edit-note-1", cx);
  view.edited.set_value("Right");
  view.saveEdit(cx);
  tree = await draw();
  assert.ok(texts(tree).includes("Right"));
  assert.ok(texts(tree).some((text) => text.includes("edited by you")));
  press(tree, "remove-note-1", cx);
  tree = await draw();
  assert.ok(texts(tree).some((text) => text.startsWith("Removed · writer")));
  assert.equal(find(tree, "edit-note-1"), null);
  assert.match(await n.currentNotes(), /no notes now/);
  press(tree, "undo-note-1", cx);
  tree = await draw();
  assert.ok(find(tree, "edit-note-1"));
  view.added.set_value("Mine");
  view.add(cx);
  tree = await draw();
  assert.equal(view.added.value(), "");
  assert.ok(texts(tree).some((text) => text.startsWith("You · ")));
});
test("a database from before gains the table", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(old, /team_notes/);
  execFileSync("sqlite3", [path, `${old}; insert into tasks (title, details, bot, state) values ('Old', '', 'writer', 'todo');`]);
  assert.equal(await n.currentNotes(), null);
  await n.addNote("New");
  assert.equal((await t.readTask(1)).title, "Old");
  assert.equal((await notes()).length, 1);
});
test("the panel says when it is empty, can't read, or some notes don't fit", async () => {
  const view = new TeamNotes();
  view.init();
  const draw = async () => {
    view.render(cx);
    await settle();
    return texts(view.render(cx));
  };
  assert.ok(!texts(view.render(cx)).includes("Nothing saved yet"));
  await settle();
  assert.ok((await draw()).includes("Nothing saved yet"));
  for (let index = 0; index < 15; index += 1) await n.addNote(`${index} ${"x".repeat(290)}`);
  assert.ok((await draw()).some((text) => /^Bots receive only the 13 notes/.test(text)));
  world.beforeExec = async () => {
    throw new Error("locked");
  };
  world.shared["bots.notesVersion"] += 1;
  assert.ok((await draw()).includes("Couldn't read the team notes: locked"));
  world.beforeExec = null;
  world.shared["bots.notesVersion"] += 1;
  assert.ok(!(await draw()).some((text) => text.startsWith("Couldn't")));
});
