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
const { answerDraft, readDraft, writeDrafts } = await import("../mods/bots/drafts.js");
const { readBot } = await import("../mods/bots/team.js");

const cx = { notify() {}, spawn: (work) => work(cx), timer: { every() {}, after() {} } };
const later = { ...cx, spawn() {} };

beforeEach(async () => {
  writeDrafts();
  await rest();
  rmSync(world.home, { recursive: true, force: true });
  ["ana", "bia"].forEach((bot) => mkdirSync(`${world.home}/botz/${bot}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude" }, "bots.selected": "ana" }, bots: { ana: "idle", bia: "idle" }, hc: [], onHc: null, closed: [], notified: [], props: { botsRoot: "~/botz", overlay: "o", names: ["ana", "bia"] } });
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

function openInbox() {
  const inbox = new Inbox();
  inbox.init(cx);
  const bot = { name: "ana" };
  inbox.waiting = { items: () => [{ kind: "question", bot }] };
  inbox.questions = { freeOption: () => 0, asked: () => null, answer: () => {} };
  return { inbox, draw: () => inbox.answerField(bot) };
}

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
