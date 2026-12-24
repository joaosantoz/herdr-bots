import "./support/register.mjs";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { rest } from "./support/rest.mjs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const { CreateDialog } = await import("../mods/bots/create.js");
const { Inbox } = await import("../mods/bots/inbox.js");
const { MemoryView } = await import("../mods/bots/memory.js");
const { ProfileView } = await import("../mods/bots/profile.js");
const { TeamNotes } = await import("../mods/bots/team-notes-view.js");
const { answerDraft, readDraft, saveDraft, writeDrafts } = await import("../mods/bots/drafts.js");
const { markOf, Questions } = await import("../mods/bots/questions.js");
const { readProfile, saveProfile } = await import("../mods/bots/profiles.js");
const { addNote, changeNote, readNotes } = await import("../mods/bots/team-notes.js");
const { readBot } = await import("../mods/bots/team.js");
const { moveAside } = await import("../mods/bots/former-bots.js");
const { query } = await import("../mods/bots/database.js");

const cx = { notify() {}, spawn: (work) => work(cx), timer: { every() {}, after() {} } };
const later = { ...cx, spawn() {} };

beforeEach(async () => {
  writeDrafts();
  await rest();
  rmSync(world.home, { recursive: true, force: true });
  ["ana", "bia"].forEach((bot) => mkdirSync(`${world.home}/botz/${bot}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude" }, "bots.selected": "ana" }, bots: { ana: "idle", bia: "idle" }, hc: [], onHc: null, afterExec: null, closed: [], notified: [], props: { botsRoot: "~/botz", overlay: "o", names: ["ana", "bia"] } });
});

const reopenHerdr = () => {
  writeDrafts();
  world.shared = JSON.parse(JSON.stringify(world.shared));
};

function openDialog() {
  const dialog = new CreateDialog();
  dialog.init(cx);
  return dialog.forms;
}

test("the windows of a new bot and of a new room keep what was typed until it is created", async () => {
  const forms = openDialog();
  forms.bot.name.type("scout", cx);
  forms.bot.job.type("looks around", cx);
  forms.room.name.type("crew", cx);
  reopenHerdr();
  const next = openDialog();
  assert.deepEqual([next.bot.name.value(), next.bot.job.value(), next.room.name.value()], ["scout", "looks around", "crew"]);
  next.room.members = ["ana", "bia"];
  next.room.create(cx);
  await rest();
  assert.equal(openDialog().room.name.value(), "");
});

async function openMemory() {
  const memory = new MemoryView();
  memory.init(() => ({ state: "waiting" }));
  memory.load = () => new Promise(() => {});
  memory.render(readBot("ana"), true, [], cx);
  await rest();
  return memory;
}

test("the note for a memory is kept, and sending it empties it", async () => {
  const memory = await openMemory();
  memory.note.type("likes tea", cx);
  memory.render(readBot("ana"), true, [], later);
  reopenHerdr();
  const next = await openMemory();
  assert.equal(next.note.value(), "likes tea");
  next.submit(cx);
  reopenHerdr();
  assert.equal((await openMemory()).note.value(), "");
});

function openNotes() {
  const notes = new TeamNotes();
  notes.init();
  return notes;
}

test("a new team note and the edit of one are kept until saved or cancelled", () => {
  const note = { id: 1, text: "old" };
  const notes = openNotes();
  notes.added.type("new one", cx);
  notes.edit(note, cx);
  notes.edited.type("old and more", cx);
  reopenHerdr();
  const next = openNotes();
  assert.equal(next.added.value(), "new one");
  assert.deepEqual(next.added.selected_range(), { start: 7, end: 7 });
  next.edit(note, cx);
  assert.equal(next.edited.value(), "old and more");
  next.leaveEdit(cx);
  next.edit(note, cx);
  assert.equal(next.edited.value(), "old");
});

async function openProfile() {
  const profile = new ProfileView();
  profile.init(() => {});
  profile.models.refresh = async () => {};
  profile.tools.read = async () => {};
  profile.open("ana", cx);
  await rest();
  return profile;
}

test("the fields of a profile are kept until saved", async () => {
  const profile = await openProfile();
  profile.role.type("Writer", cx);
  reopenHerdr();
  const next = await openProfile();
  assert.equal(next.role.value(), "Writer");
  next.save(cx);
  await rest();
  reopenHerdr();
  assert.equal(readDraft("profile ana"), null);
});

function openInbox(asked = { text: "Which one?", options: [{ label: "A" }, { label: "Type something", free: true }] }) {
  const inbox = new Inbox();
  inbox.init(cx);
  const bot = { name: "ana" };
  inbox.waiting = { items: () => [{ kind: "question", bot }] };
  inbox.questions = { freeOption: () => 0, asked: () => asked, answer: () => {} };
  return { inbox, draw: () => inbox.answerPart(bot, true) };
}

const another = { text: "Another?", options: [{ label: "B" }] };

test("a free answer of the Inbox is kept, offered again and emptied by sending", () => {
  const first = openInbox();
  first.inbox.openField("ana", cx);
  first.inbox.fields.ana.type("half an answer", cx);
  reopenHerdr();
  const next = openInbox();
  assert.deepEqual(texts(next.draw()), ["Continue your answer"]);
  press(next.draw(), "write-ana", cx);
  assert.equal(next.inbox.fields.ana.value(), "half an answer");
  next.inbox.write("ana", "half an answer", cx);
  assert.equal(readDraft(answerDraft("ana")), null);
});

test("a note that changed after its edit was typed isn't saved over without being seen", async () => {
  await addNote("deploy on friday");
  const [note] = await readNotes();
  const notes = openNotes();
  notes.edit(note, cx);
  notes.edited.type("deploy on friday at 10", cx);
  reopenHerdr();
  await changeNote(note, "never deploy on friday");
  const next = openNotes();
  const [changed] = await readNotes();
  next.edit(changed, cx);
  assert.ok(texts(next.editor(changed)).some((text) => text.includes("It now says: never deploy on friday")));
  next.saveEdit(cx);
  await rest();
  assert.equal((await readNotes())[0].text, "never deploy on friday");
  press(next.editor(changed), "keep-my-edit", cx);
  next.saveEdit(cx);
  await rest();
  assert.equal((await readNotes())[0].text, "deploy on friday at 10");
});

test("a profile that changed after it was typed isn't saved over without being seen", async () => {
  const profile = await openProfile();
  profile.description.type("mine", cx);
  reopenHerdr();
  await saveProfile("ana", { description: "written by the bot" });
  const next = await openProfile();
  assert.ok(texts(next.unsavedNotice()).some((text) => text.includes("It now says: written by the bot")));
  next.save(cx);
  await rest();
  assert.equal(readProfile("ana").description, "written by the bot");
  press(next.unsavedNotice(), "keep-my-profile", cx);
  next.save(cx);
  await rest();
  assert.equal(readProfile("ana").description, "mine");
});

test("a kept answer is offered only for its question", () => {
  const first = openInbox();
  first.inbox.openField("ana", cx);
  first.inbox.fields.ana.type("half an answer", cx);
  reopenHerdr();
  const other = openInbox(another);
  assert.deepEqual(texts(other.draw()), ["You wrote this for another question:", "half an answer", "Use it here", "Discard"]);
  press(other.draw(), "discard-ana", cx);
  assert.deepEqual(texts(other.draw()), ["Write an answer"]);
  press(other.draw(), "write-ana", cx);
  assert.equal(other.inbox.fields.ana.value(), "");
});

test("an answer for another question is used in the new one only when the user says so", () => {
  saveDraft(answerDraft("ana"), { question: "an old one", text: "half an answer" });
  const { inbox, draw } = openInbox(another);
  press(draw(), "use-ana", cx);
  assert.equal(inbox.fields.ana.value(), "half an answer");
  reopenHerdr();
  assert.deepEqual(texts(openInbox(another).draw()), ["Continue your answer"]);
});

test("an answer that fails because the question changed stays in view, with its reason", () => {
  let asked = { text: "Which one?", options: [{ label: "A" }] };
  const { inbox, draw } = openInbox(asked);
  inbox.questions.asked = () => asked;
  inbox.questions.answer = (_bot, _asked, _option, _text, _cx, onFailure) => {
    asked = another;
    onFailure();
  };
  inbox.openField("ana", cx);
  inbox.fields.ana.type("my long answer", cx);
  inbox.write("ana", "my long answer", cx);
  assert.deepEqual(texts(draw()), ["You wrote this for another question:", "my long answer", "Use it here", "Discard"]);
  reopenHerdr();
  assert.ok(texts(openInbox(another).draw()).includes("my long answer"));
});

test("an answer for another question is shown when the new one takes no text, without offering to use it", () => {
  saveDraft(answerDraft("ana"), { question: "an old one", text: "half an answer" });
  const { inbox } = openInbox(another);
  assert.deepEqual(texts(inbox.answerPart({ name: "ana" }, false)), ["You wrote this for another question:", "half an answer", "Discard"]);
  saveDraft(answerDraft("ana"), null);
  assert.deepEqual(texts(inbox.answerPart({ name: "ana" }, false)), []);
});

test("an answer that fails late keeps what was typed in the meantime", () => {
  let fail;
  let asked = { text: "Which one?", options: [{ label: "A" }] };
  const { inbox, draw } = openInbox(asked);
  inbox.questions.asked = () => asked;
  inbox.questions.answer = (_bot, _asked, _option, _text, _cx, onFailure) => (fail = onFailure);
  inbox.openField("ana", cx);
  inbox.write("ana", "first", cx);
  asked = another;
  press(draw(), "write-ana", cx);
  inbox.fields.ana.type("second", cx);
  fail();
  assert.deepEqual(texts(draw()), ["You wrote this for another question:", "first\nsecond", "Use it here", "Discard"]);
});

test("answering a question by an option forgets its kept answer", () => {
  const question = { text: "Which one?", options: [{ label: "A" }] };
  saveDraft(answerDraft("ana"), { question: markOf(question), text: "half" });
  const questions = new Questions();
  questions.finish({ name: "ana" }, { question }, { outcome: "answered", question: null }, 0, null);
  assert.equal(readDraft(answerDraft("ana")), null);
});

test("a value written while the profile is open counts as changed for a field that still shows the old one", async () => {
  await saveProfile("ana", { description: "old" });
  const profile = await openProfile();
  await saveProfile("ana", { description: "written by the bot" });
  profile.description.type("old plus mine", cx);
  assert.ok(texts(profile.unsavedNotice()).some((text) => text.includes("It now says: written by the bot")));
  profile.save(cx);
  await rest();
  assert.equal(readProfile("ana").description, "written by the bot");
});

test("saving one field doesn't hide that the bot wrote another one that still shows the old text", async () => {
  await saveProfile("ana", { description: "old" });
  const profile = await openProfile();
  await saveProfile("ana", { description: "written by the bot" });
  profile.role.type("Writer", cx);
  profile.save(cx);
  await rest();
  assert.equal(readProfile("ana").role, "Writer");
  profile.description.type("old plus mine", cx);
  assert.ok(texts(profile.unsavedNotice()).some((text) => text.includes("It now says: written by the bot")));
  profile.save(cx);
  await rest();
  assert.equal(readProfile("ana").description, "written by the bot");
});

test("a field typed during a save keeps the text it started from", async () => {
  await saveProfile("ana", { description: "old", role: "Reader" });
  const profile = await openProfile();
  profile.role.type("Writer", cx);
  profile.save(cx);
  profile.description.type("old plus mine", cx);
  profile.role.type("Writer and more", cx);
  await rest();
  assert.deepEqual(readDraft("profile ana").from, { role: "Writer", description: "old" });
  assert.deepEqual(profile.changedSince(), []);
  await saveProfile("ana", { description: "written by the bot" });
  assert.deepEqual(profile.changedSince(), ["description"]);
});

test("a field typed before the bot wrote it keeps its warning after another one is saved", async () => {
  await saveProfile("ana", { description: "old", role: "Reader" });
  const profile = await openProfile();
  profile.role.type("Writer", cx);
  profile.save(cx);
  profile.description.type("old plus mine", cx);
  await saveProfile("ana", { description: "written by the bot" });
  await rest();
  assert.deepEqual(profile.changedSince(), ["description"]);
});

test("a field typed during a save keeps the text it started from, also when another bot is open at its end", async () => {
  await saveProfile("ana", { description: "old", role: "Reader" });
  const profile = await openProfile();
  world.afterExec = async (sql) => {
    if (!sql.includes("insert or replace into bot_profiles")) return;
    world.afterExec = null;
    await query`update bot_profiles set description = 'written by the bot' where bot = 'ana'`;
  };
  profile.role.type("Writer", cx);
  profile.save(cx);
  profile.description.type("old plus mine", cx);
  profile.open("bia", cx);
  await rest();
  assert.equal(readProfile("ana").description, "written by the bot");
  assert.equal(readDraft("profile ana").from.description, "old");
  profile.open("ana", cx);
  assert.deepEqual(profile.changedSince(), ["description"]);
});

test("a field that another writer changed during its own save is warned about", async () => {
  await saveProfile("ana", { role: "Reader" });
  const profile = await openProfile();
  world.afterExec = async (sql) => {
    if (!sql.includes("insert or replace into bot_profiles")) return;
    world.afterExec = null;
    await query`update bot_profiles set role = 'written by the bot' where bot = 'ana'`;
  };
  profile.role.type("Writer", cx);
  profile.save(cx);
  await rest();
  assert.deepEqual(profile.changedSince(), ["role"]);
  profile.save(cx);
  await rest();
  assert.equal(readProfile("ana").role, "written by the bot");
});

test("a field saved and typed again isn't warned about", async () => {
  const profile = await openProfile();
  profile.role.type("Writer", cx);
  profile.save(cx);
  await rest();
  profile.role.type("Writer again", cx);
  assert.deepEqual(profile.changedSince(), []);
});

test("an answer goes with its bot, and a new one of the same name doesn't get it", async () => {
  let fail;
  const { inbox, draw } = openInbox();
  inbox.questions.answer = (_bot, _asked, _option, _text, _cx, onFailure) => (fail = onFailure);
  inbox.openField("ana", cx);
  inbox.fields.ana.type("old plan", cx);
  await moveAside("ana");
  assert.equal(readDraft(answerDraft("ana")), null);
  assert.deepEqual(texts(draw()), ["Write an answer"]);
  inbox.openField("ana", cx);
  inbox.write("ana", "old plan", cx);
  await moveAside("ana");
  fail();
  assert.equal(readDraft(answerDraft("ana")), null);
});

test("an answer isn't sent to a question that replaced its own", () => {
  let asked = { text: "Delete A?", options: [{ label: "Yes" }] };
  const sent = [];
  const { inbox, draw } = openInbox();
  Object.assign(inbox.questions, { asked: () => asked, answer: (...values) => sent.push(values) });
  inbox.openField("ana", cx);
  inbox.fields.ana.type("yes", cx);
  asked = { text: "Delete B?", options: [{ label: "Yes" }] };
  inbox.write("ana", "yes", cx);
  assert.deepEqual(sent, []);
  assert.ok(texts(draw()).includes("yes"));
});

test("the card of a question that takes no text still shows an answer for another one", () => {
  saveDraft(answerDraft("ana"), { question: "an old one", text: "half an answer" });
  const { inbox } = openInbox();
  inbox.questions.follow = () => ({ text: "Sure?", options: [{ label: "Yes" }], isPartial: false, isReady: true });
  const shown = texts(inbox.questionItem({ bot: { ...readBot("ana") }, tasks: [] }, cx));
  assert.ok(shown.includes("half an answer"));
});

test("a question keeps its answer when only the text typed in its free option changes", () => {
  const typed = (label) => ({ text: "Which one?", options: [{ label: "A" }, { label, free: true }] });
  assert.equal(markOf(typed("Type something")), markOf(typed("Type something else")));
});

test("text typed while a note is being saved stays in the edit", async () => {
  await addNote("one");
  const [note] = await readNotes();
  const notes = openNotes();
  notes.edit(note, cx);
  notes.edited.type("one  two", cx);
  notes.saveEdit(cx);
  notes.edited.type("one two three", cx);
  await rest();
  const [saved] = await readNotes();
  assert.equal(saved.text, "one two");
  assert.equal(notes.editing.id, note.id);
  assert.deepEqual(notes.changedNotice(saved), []);
  assert.equal(readDraft(`team-note ${note.id}`).text, "one two three");
  notes.saveEdit(cx);
  await rest();
  assert.equal((await readNotes())[0].text, "one two three");
});

test("a name typed while a room is being created is kept for the next one", async () => {
  const { room } = openDialog();
  room.name.type("crew", cx);
  room.members = ["ana", "bia"];
  room.create(cx);
  room.name.type("another crew", cx);
  await rest();
  assert.equal(openDialog().room.name.value(), "another crew");
});

test("a typed answer stays in view, only to read and copy, when the app stops seeing the whole request", () => {
  const { inbox } = openInbox();
  inbox.openField("ana", cx);
  inbox.write("ana", "my long answer", cx);
  inbox.bringBack("ana", inbox.askedMark("ana"), "my long answer");
  const card = (isPartial) => {
    const asked = inbox.questions.asked();
    inbox.questions.follow = () => ({ ...asked, asked, isPartial, typed: isPartial ? "an older one" : null, notes: [], see() {} });
    return inbox.questionItem({ bot: { name: "ana" }, tasks: [] }, cx);
  };
  assert.ok(texts(card(true)).includes("my long answer"));
  assert.equal(texts(card(true)).includes("an older one"), false);
  assert.ok(find(card(true), "copy-typed"));
  assert.equal(find(card(true), "field-ana"), null);
  assert.equal(find(card(false), "copy-typed"), null);
  assert.equal(inbox.fields.ana.value(), "my long answer");
});
