import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, openTerminals, prepare, run, settle } from "./support/command.mjs";
const { texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { allow, refuse } = await import(base + "permissions.js");
const { addNote, currentNotes, fittingNotes, readNotes, removeNote, restoreNote } = await import(base + "team-notes.js");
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
