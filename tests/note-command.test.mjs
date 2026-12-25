import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, openTerminals, prepare, run, settle } from "./support/command.mjs";
const { texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { allow, refuse } = await import(base + "permissions.js");
const { acceptNotes, addNote, changeNote, currentNotes, fittingNotes, readNotes, removeNote, restoreNote } = await import(base + "team-notes.js");
const { TeamNotes } = await import(base + "team-notes-view.js");

const as = (caller, ...args) => {
  openTerminals(caller);
  return run(["note", ...args]);
};
const ask = (...args) => as("planner", ...args);
const save = (author, text, time) => query`insert into team_notes (text, fingerprint, first_fingerprint, author, source, place, created_at, changed_at) values (${text}, ${text.toLowerCase()}, ${text.toLowerCase()}, ${author}, 'task', 'Fix it', ${time}, ${time})`;
const removed = async () => (await readNotes()).filter((note) => note.removed).map(({ id, removed_by: bot }) => [id, bot]);
async function refused(result, message, code = 1) {
  const before = await removed();
  const { code: ended, stdout, stderr } = await result;
  assert.deepEqual([ended, stdout, stderr.split("\n")[0]], [code, "", message]);
  assert.deepEqual(await removed(), before);
}

beforeEach(async () => {
  await prepare();
  await allow("planner", "notes");
  await save("writer", "Old | fact", "2026-12-01T12:00:00.000Z");
  await save("", "New fact", "2026-12-02T12:00:00.000Z");
});
after(cleanUp);

test("a removed note leaves what the bots receive, and restore brings it back", async () => {
  assert.deepEqual(await ask("remove", "1"), { code: 0, stdout: "Note 1 was removed: Old | fact\nTo bring it back, run bots note restore 1.\n", stderr: "" });
  assert.deepEqual(await removed(), [[1, "planner"]]);
  assert.doesNotMatch(await currentNotes(), /Old/);
  assert.match((await ask("list", "removed")).stdout, /^Note 1, by writer, 2026-12-01 \d\d:\d\d, removed by planner\.\n {2}Old \| fact\n$/);
  assert.equal((await ask("restore", "1")).stdout, "Note 1 is back: Old | fact\n");
  assert.deepEqual(await removed(), []);
  assert.match(await currentNotes(), /Old \| fact/);
  assert.equal((await ask("list", "removed")).stdout, "There are no notes here.\n");
});

test("without the permission a bot only reads, and the others are not enough", async () => {
  const message = (name) => `${name} can't manage team notes. Only the user can allow it, in the profile of ${name}. Nothing was changed.`;
  await ask("remove", "2");
  await refuse("planner", "notes");
  for (const permission of ["board", "models", "profiles", "approval"]) await allow("planner", permission);
  await refused(ask("remove", "1"), message("planner"));
  await refused(ask("restore", "2"), message("planner"));
  await refused(as("writer", "remove", "1"), message("writer"));
  assert.match((await as("writer", "list")).stdout, /Note 1, by writer/);
});

test("a change that can't be made is refused with a reason", async () => {
  await refused(ask("remove", "9"), "There is no note 9. Nothing was changed.");
  await refused(ask("restore", "1"), "Note 1 is not removed. Nothing was changed.");
  await refused(ask("remove", "1 or 1"), "Say the number of the note, such as 12. bots note list prints it.", 2);
  await refused(as("nobody", "remove", "1"), "Only a bot can change a team note, from its own terminal, and this one was not recognized. Here you can use list.");
  await ask("remove", "1");
  await refused(ask("remove", "1"), "Note 1 was already removed. Nothing was changed.");
  await addNote("old | fact");
  await refused(ask("restore", "1"), "The team already has this note. Nothing was changed.");
});

test("a bot doesn't bring back what the user removed, also after a bot had removed it before", async () => {
  await ask("remove", "1");
  await restoreNote(1);
  await removeNote(1);
  await refused(ask("restore", "1"), "The user removed note 1. Only the user can bring it back. Nothing was changed.");
  assert.equal((await ask("list", "removed")).stdout, "There are no notes here.\n");
});

test("a refused removal doesn't let a bot see or bring back what the user removed", async () => {
  await removeNote(1);
  await refused(ask("remove", "1"), "Note 1 was already removed. Nothing was changed.");
  await refused(ask("restore", "1"), "The user removed note 1. Only the user can bring it back. Nothing was changed.");
  assert.equal((await ask("list", "removed")).stdout, "There are no notes here.\n");
});

test("removing again a note that a bot removed keeps who removed it", async () => {
  await ask("remove", "1");
  await removeNote(1);
  assert.deepEqual(await removed(), [[1, "planner"]]);
});

test("the list says which notes the bots don't receive, the same ones that the app leaves out", async () => {
  for (let index = 0; index < 16; index += 1) await save("writer", `${index} ${index % 2 ? "🎨".repeat(140) : "é".repeat(280)}`, `2026-12-03T12:00:${10 + index}.000Z`);
  const kept = fittingNotes(await readNotes()).map(({ id }) => id);
  const { stdout } = await ask("list");
  const lines = stdout.split("\n").filter((line) => line.startsWith("Note "));
  assert.equal(lines.length, 18);
  assert.deepEqual(lines.filter((line) => !line.includes("don't receive it")).map((line) => Number(line.match(/\d+/)[0])), kept);
  assert.ok(kept.length < 18);
});

test("the memory view says which bot removed a note", async () => {
  await ask("remove", "1");
  const view = new TeamNotes();
  view.init();
  view.showRemoved = true;
  view.render(cx);
  await settle();
  assert.ok(texts(view.render(cx)).some((text) => text.startsWith("Removed by planner · writer")));
});

const current = async (id) => {
  const { text, author, edited, edited_by: editor } = (await readNotes()).find((note) => note.id === id);
  return [text, author, edited, editor];
};

test("an edited note keeps its author, says who edited it, and the bots receive the new text", async () => {
  assert.deepEqual(await ask("edit", "1", "It's  a\n new | fact"), { code: 0, stdout: "Note 1 was edited. It now says: It's a new | fact\nBefore: Old | fact\n", stderr: "" });
  assert.deepEqual(await current(1), ["It's a new | fact", "writer", 1, "planner"]);
  assert.match(await currentNotes(), /\n- writer: It's a new \| fact\n- User: New fact$/);
  assert.match((await ask("list")).stdout, /^Note 1, by writer, 2026-12-01 \d\d:\d\d, edited by planner\.\n/);
  const view = new TeamNotes();
  view.init();
  view.render(cx);
  await settle();
  assert.ok(texts(view.render(cx)).some((text) => text.startsWith("writer · ") && text.includes("edited by planner")));
  await changeNote({ id: 1, text: "It's a new | fact" }, "Mine");
  assert.deepEqual(await current(1), ["Mine", "writer", 1, null]);
  assert.match((await ask("list")).stdout, /edited by the user\./);
});

test("an edit that can't be made is refused, and the note stays as it was", async () => {
  const kept = async (result, message, code) => {
    await refused(result, message, code);
    assert.deepEqual(await current(1), ["Old | fact", "writer", 0, null]);
  };
  await kept(as("writer", "edit", "1", "x"), "writer can't manage team notes. Only the user can allow it, in the profile of writer. Nothing was changed.");
  await kept(ask("edit", "9", "x"), "There is no note 9. Nothing was changed.");
  await kept(ask("edit", "1", "Old | fact"), "Note 1 already says this. Nothing was changed.");
  await kept(ask("edit", "1", "NEW fact. "), "The team already has a note with this text. Nothing was changed.");
  await kept(ask("edit", "1", " \u200b. "), "The note is empty. To take it out, use bots note remove 1. Nothing was changed.");
  await kept(ask("edit", "1", "🎨".repeat(151)), "The note has more than 300 characters. Nothing was changed.");
  await kept(ask("edit", "1", "two", "words"), "Put the whole text between quotes.", 2);
  await kept(ask("edit", "1"), 'Say the new text, as in: bots note edit 1 "The text"', 2);
  await ask("remove", "1");
  await kept(ask("edit", "1", "x"), "Note 1 was removed, so it can't be edited. Nothing was changed.");
});

test("an edited text is the same that the screen would save", async () => {
  const saved = async () => (await query`select text, fingerprint from team_notes where id = 1`)[0];
  for (const text of ["🎨".repeat(150), " A\u0301rea\u200d  TE\u0301CNICA. . ", "a\u00a0b\u3000c", "ΟΔΟΣ ΣΑΣ Σ", "$(touch x) `id` '; drop table team_notes; --", "-n"]) {
    await ask("edit", "1", text);
    const byCommand = await saved();
    await changeNote({ id: 1, text: byCommand.text }, "Another");
    await changeNote({ id: 1, text: "Another" }, text);
    assert.deepEqual(byCommand, await saved());
    await query`delete from corrected_notes`;
  }
});

const byUser = "The user removed or corrected a note with this text. Only the user can bring it back. Nothing was changed.";
const edited = async (id, text) => assert.equal((await ask("edit", String(id), text)).code, 0);

test("a bot can't write again the text of a note that the user removed, and can for one that a bot removed", async () => {
  await removeNote(2);
  await refused(ask("edit", "1", "new FACT."), byUser);
  await save("writer", "Third", "2026-12-03T12:00:00.000Z");
  await ask("remove", "3");
  await edited(1, "Third");
});

test("a bot can't write again what the user corrected, also after other edits, and undoes its own", async () => {
  await edited(1, "By bot");
  await edited(1, "By bot again");
  await edited(1, "Old | fact");
  await edited(1, "By bot");
  await changeNote({ id: 1, text: "By bot" }, "Right");
  for (const text of ["By bot", "by BOT."]) await refused(ask("edit", "1", text), byUser);
  await changeNote({ id: 2, text: "New fact" }, "Newer");
  await edited(2, "Newest");
  await refused(ask("edit", "2", "New fact"), byUser);
  await edited(2, "Newer");
  assert.deepEqual((await readNotes()).map(({ text }) => text).toSorted(), ["Newer", "Right"]);
});

test("a correction from before the app kept them counts too", async () => {
  await query`update team_notes set text = 'Right', fingerprint = 'right', edited = 1 where id = 1`;
  await refused(ask("edit", "2", "Old | fact"), byUser);
  await edited(1, "By bot");
  await refused(ask("edit", "1", "Old | fact"), byUser);
  await edited(1, "Right");
});

test("a text that the user writes again is free, and undoing keeps working", async () => {
  await changeNote({ id: 1, text: "Old | fact" }, "Right");
  await changeNote({ id: 1, text: "Right" }, "Old | fact");
  await removeNote(2);
  await addNote("New fact");
  await edited(3, "By bot");
  await edited(3, "New fact");
  await edited(1, "By bot");
  await edited(1, "Old | fact");
});

test("restore doesn't bring back a text that the user removed or corrected later in another note", async () => {
  await ask("remove", "1");
  await ask("remove", "2");
  await addNote("Old | fact");
  await removeNote(3);
  await refused(ask("restore", "1"), byUser);
  await addNote("New fact");
  await changeNote({ id: 4, text: "New fact" }, "Right");
  await refused(ask("restore", "2"), byUser);
  await addNote("Old | fact");
  await ask("remove", "5");
  assert.equal((await ask("restore", "5")).code, 0);
});

test("a bot doesn't undo its edit to a text that the user added and took out meanwhile", async () => {
  await edited(1, "By bot");
  await addNote("Old | fact");
  await removeNote(3);
  await refused(ask("edit", "1", "Old | fact"), byUser);
  await edited(2, "By bot too");
  await addNote("New fact");
  await changeNote({ id: 4, text: "New fact" }, "Right");
  await refused(ask("edit", "2", "New fact"), byUser);
});

test("the text of a bot that the user corrected doesn't come back at the end of an answer", async () => {
  await edited(1, "By bot");
  await changeNote({ id: 1, text: "By bot" }, "Right");
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Fix it', '', 'writer', 'doing'); insert into task_runs (id, task, bot, state, comment) values (1, 1, 'writer', 'sent', '')`;
  await acceptNotes({ kind: "task", id: 1 }, "Done\nTEAM NOTE: By bot\nTEAM NOTE: Other");
  assert.deepEqual((await readNotes()).map(({ text }) => text).toSorted(), ["New fact", "Other", "Right"]);
});

test("a text that the user corrected and then chose again is not refused", async () => {
  await changeNote({ id: 1, text: "Old | fact" }, "Right");
  await addNote("Old | fact");
  await ask("remove", "3");
  assert.equal((await ask("restore", "3")).code, 0);
  await changeNote({ id: 2, text: "New fact" }, "Newer");
  await changeNote({ id: 2, text: "Newer" }, "New fact");
  await ask("remove", "2");
  await edited(1, "New fact");
});
