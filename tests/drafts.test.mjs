import "./support/register.mjs";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { rest } from "./support/rest.mjs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const { BotsChat } = await import("../mods/bots/chat.js");
const { BotsList } = await import("../mods/bots/list.js");
const { Inbox } = await import("../mods/bots/inbox.js");
const { PlanDialog } = await import("../mods/bots/plan-dialog.js");
const { Questions } = await import("../mods/bots/questions.js");
const { RoomChat } = await import("../mods/bots/room.js");
const { TaskDialog } = await import("../mods/bots/task-dialog.js");
const { readDraft, saveDraft, writeDrafts } = await import("../mods/bots/drafts.js");
const { selectBot, selectRoom } = await import("../mods/bots/team.js");
const { query } = await import("../mods/bots/database.js");
const rooms = await import("../mods/bots/rooms.js");
const tasks = await import("../mods/bots/tasks.js");

const cx = { notify() {}, spawn: (work) => work(cx), timer: { every() {}, after() {} } };

const reopenHerdr = () => {
  writeDrafts();
  world.shared = JSON.parse(JSON.stringify(world.shared));
};

function openChat() {
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  return chat;
}

async function draw(view) {
  view.render(cx);
  await rest();
  return view.render(cx);
}

async function openCard(id, more = {}) {
  world.props = { botsRoot: "~/botz", overlay: "o", part: "task", task: id, ...more };
  const card = new TaskDialog();
  card.init(cx);
  await rest();
  return card;
}

const plan = [{ bot: "bia", title: "Write", details: "the page", done_when: "", skill: null, waits_for: [] }, { bot: "bia", title: "Check", details: "", done_when: "", skill: null, waits_for: [0] }];

function openPlanOf(delegation) {
  world.props = { botsRoot: "~/botz", overlay: "o", part: "plan", task: { id: 1, title: "Ship", bot: "ana", delegation, plan, skill: "", round: 1 } };
  const dialog = new PlanDialog();
  dialog.init(cx);
  return dialog;
}

beforeEach(async () => {
  writeDrafts();
  await rest();
  rmSync(world.home, { recursive: true, force: true });
  ["ana", "bia"].forEach((bot) => mkdirSync(`${world.home}/botz/${bot}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude" } }, bots: { ana: "idle", bia: "idle" }, hc: [], onHc: null, closed: [], notified: [], props: { botsRoot: "~/botz", overlay: "o" } });
});

test("what was typed to a bot comes back in the right conversation after Herdr opens again", async () => {
  selectBot("ana");
  const chat = openChat();
  await draw(chat);
  chat.message.type("half a thought ", cx);
  chat.render(cx);
  selectBot("bia");
  await draw(chat);
  assert.equal(chat.message.value(), "");
  chat.message.type("other", cx);
  chat.render(cx);
  reopenHerdr();
  const next = openChat();
  await draw(next);
  assert.equal(next.message.value(), "other");
  selectBot("ana");
  await draw(next);
  assert.equal(next.message.value(), "half a thought ");
});

test("opening another conversation never copies the text of the one before, even if it draws first", async () => {
  selectBot("bia");
  saveDraft("chat bia", "for bia");
  saveDraft("chat ana", "for ana");
  const chat = openChat();
  await draw(chat);
  const late = [];
  const slow = { ...cx, spawn: (work) => late.push(work) };
  selectBot("ana");
  chat.render(slow);
  chat.render(slow);
  late.forEach((work) => work(cx));
  await rest();
  chat.render(cx);
  assert.deepEqual([chat.message.value(), readDraft("chat ana"), readDraft("chat bia")], ["for ana", "for ana", "for bia"]);
});

test("sending erases the draft from the disk at once", async () => {
  selectBot("ana");
  const chat = openChat();
  await draw(chat);
  chat.message.type("hello", cx);
  chat.render(cx);
  writeDrafts();
  assert.equal(Object.values(world.shared["bots.drafts"]).length, 1);
  chat.send("hello", cx);
  assert.deepEqual(world.shared["bots.drafts"], {});
});

test("a room keeps its text and sending erases it", async () => {
  await rooms.createRoom("team", ["ana", "bia"]);
  await rooms.readRooms();
  selectRoom("team");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  room.message.type("for the room", cx);
  room.render(cx);
  reopenHerdr();
  const next = new RoomChat();
  next.init(cx);
  await draw(next);
  assert.equal(next.message.value(), "for the room");
  next.send("for the room", cx);
  assert.deepEqual(world.shared["bots.drafts"], {});
  await rest();
});

test("a bot and a room with the same name, or another folder of bots, don't share a draft", () => {
  saveDraft("chat team", "one");
  assert.equal(readDraft("room team"), null);
  world.props = { botsRoot: "~/other" };
  assert.equal(readDraft("chat team"), null);
});

test("the list writes the drafts twice a second, and nothing when nothing changed", () => {
  const timers = [];
  new BotsList().init({ ...cx, spawn() {}, timer: { every: (time, work) => timers.push([time, work]), after() {} } });
  assert.ok(timers.some(([time, work]) => time === 500 && work === writeDrafts));
  saveDraft("chat ana", "x");
  const before = world.shared["bots.drafts"];
  writeDrafts();
  assert.equal(world.shared["bots.drafts"], before);
});

test("a new card closed with Esc brings everything back, and creating it erases the draft", async () => {
  const card = await openCard(null);
  assert.equal(find(card.render(cx), "discard-draft"), null);
  card.title.type("Fix the page", cx);
  card.details.type("line one\nline two", cx);
  card.chooseKind("epic", cx);
  press(card.render(cx), "bot-bia", cx);
  reopenHerdr();
  const next = await openCard(null);
  assert.deepEqual([next.title.value(), next.details.value(), next.isEpic, next.bot], ["Fix the page", "line one\nline two", true, "bia"]);
  assert.ok(texts(next.render(cx)).includes("The text you didn't save is back."));
  next.save(cx);
  await rest();
  assert.equal(next.error, null);
  assert.deepEqual(world.shared["bots.drafts"], {});
  assert.equal((await openCard(null)).title.value(), "");
});

test("choosing only a bot or a kind isn't text to keep", async () => {
  const card = await openCard(null);
  press(card.render(cx), "bot-bia", cx);
  card.chooseKind("epic", cx);
  assert.equal(readDraft("card new"), null);
});

test("discarding asks twice, clears the window and erases the draft", async () => {
  const card = await openCard(null);
  card.title.type("Fix", cx);
  card.comment.type("x", cx);
  press(card.render(cx), "discard-draft", cx);
  assert.equal(card.title.value(), "Fix");
  assert.ok(texts(card.render(cx)).includes("Press again to discard"));
  card.title.type("Fix it", cx);
  assert.ok(texts(card.render(cx)).includes("Discard changes"));
  press(card.render(cx), "discard-draft", cx);
  press(card.render(cx), "discard-draft", cx);
  assert.deepEqual([card.title.value(), card.comment.value(), readDraft("card new")], ["", "", null]);
  assert.equal(find(card.render(cx), "discard-draft"), null);
});

test("an existing card keeps only what changed and takes the rest from the card", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  const card = await openCard(1);
  assert.equal(readDraft("card 1"), null);
  card.details.type("mine", cx);
  await tasks.changeTask(1, { title: "Write it" });
  const next = await openCard(1);
  assert.deepEqual([next.title.value(), next.details.value(), next.notice], ["Write it", "mine", "The text you didn't save is back."]);
  await tasks.changeTask(1, { details: "theirs" });
  const last = await openCard(1);
  assert.deepEqual([last.details.value(), last.notice], ["mine", "The text you didn't save is back. The card changed meanwhile."]);
  last.details.type("mine!", cx);
  assert.equal((await openCard(1)).notice, "The text you didn't save is back. The card changed meanwhile.");
  press(last.render(cx), "discard-draft", cx);
  press(last.render(cx), "discard-draft", cx);
  assert.deepEqual([last.details.value(), last.notice, readDraft("card 1")], ["theirs", "", null]);
});

test("a failed save keeps the draft, a good one erases it, and so does deleting the card", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  const card = await openCard(1);
  card.details.type("mine", cx);
  card.command.type("true", cx);
  card.folder.type("/does/not/exist", cx);
  card.save(cx);
  await rest();
  assert.ok(card.error);
  assert.equal(readDraft("card 1").changes.details, "mine");
  card.command.type("", cx);
  card.save(cx);
  await rest();
  assert.deepEqual([card.error, readDraft("card 1")], [null, null]);
  const next = await openCard(1);
  next.details.type("again", cx);
  press(next.render(cx), "delete-task", cx);
  press(next.render(cx), "delete-task", cx);
  await rest();
  assert.equal(readDraft("card 1"), null);
});

test("the answer to a finished card comes back, and sending it erases only it", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  await tasks.moveTask(1, "todo", "done");
  const card = await openCard(1);
  assert.equal(card.editing, false);
  card.comment.type("change the end", cx);
  const next = await openCard(1);
  assert.deepEqual([next.comment.value(), next.editing], ["change the end", false]);
  next.edit(cx);
  next.details.type("mine", cx);
  const both = await openCard(1);
  assert.deepEqual([both.comment.value(), both.details.value(), both.editing], ["change the end", "mine", true]);
  both.sendBack("change the end", cx);
  await rest();
  assert.deepEqual([both.error, readDraft("card 1").comment, readDraft("card 1").changes], [null, "", { details: "mine" }]);
});

test("a card that is with its bot opens as always, with the text one press away", async () => {
  await tasks.createTask({ title: "Ship", details: "old", bot: "ana", is_epic: true });
  const card = await openCard(1, { edit: true });
  card.details.type("mine", cx);
  await tasks.startTask(1, "todo");
  await query`update task_runs set state = 'sent'`;
  const next = await openCard(1);
  assert.deepEqual([next.editing, next.details.value()], [false, "mine"]);
  assert.ok(find(next.render(cx), "discard-draft"));
});

test("a plan brings back texts, bots, order and removed tasks, and can be discarded", () => {
  world.shared["bots.profiles"] = { bia: { reports_to: "ana" } };
  const dialog = openPlanOf(7);
  assert.equal(find(dialog.render(), "discard-draft"), null);
  dialog.subtasks[0].details.type("the whole page", cx);
  const next = openPlanOf(7);
  assert.deepEqual(next.values().map((part) => [part.title, part.details, part.waits_for]), [["Write", "the whole page", []], ["Check", "", [0]]]);
  assert.ok(texts(next.render()).includes("The text you didn't save is back."));
  next.remove(next.subtasks[0], cx);
  assert.deepEqual(openPlanOf(7).values().map((part) => part.title), ["Check"]);
  assert.equal(openPlanOf(8).values().length, 2);
  const last = openPlanOf(7);
  press(last.render(), "discard-draft", cx);
  assert.equal(last.values().length, 1);
  press(last.render(), "discard-draft", cx);
  assert.deepEqual([last.values().length, readDraft("plan 7"), find(last.render(), "discard-draft")], [2, null, null]);
});

test("closing a window in the middle of a save leaves no draft of what was saved", async () => {
  const card = await openCard(null);
  card.title.type("Once", cx);
  card.save({ ...cx, spawn: (work) => void work(cx) });
  assert.equal(readDraft("card new"), null);
  await rest();
  const dialog = openPlanOf(7);
  world.shared["bots.profiles"] = { bia: { reports_to: "ana" } };
  dialog.subtasks[0].details.type("mine", cx);
  dialog.finish(() => new Promise(() => {}), cx);
  assert.equal(readDraft("plan 7"), null);
});

test("saving a plan erases its draft, and a failure keeps it", async () => {
  world.shared["bots.profiles"] = { bia: { reports_to: "ana" } };
  const dialog = openPlanOf(7);
  dialog.subtasks[0].details.type("mine", cx);
  dialog.finish(async () => {
    throw new Error("no");
  }, cx);
  await rest();
  assert.deepEqual([dialog.error, Boolean(readDraft("plan 7"))], ["no", true]);
  dialog.finish(async () => {}, cx);
  await rest();
  assert.equal(readDraft("plan 7"), null);
});

test("a card that loads doesn't write a draft, even if filling a field counts as a change", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  (await openCard(1)).details.type("mine", cx);
  world.props = { botsRoot: "~/botz", overlay: "o", part: "task", task: 1 };
  const card = new TaskDialog();
  card.init(cx);
  [card.title, card.details, card.condition].forEach((field) => {
    field.set_value = (text) => field.type(text, cx);
  });
  await rest();
  assert.deepEqual([card.details.value(), readDraft("card 1").changes], ["mine", { details: "mine" }]);
});

test("a draft that is now equal to the card goes away in silence", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  (await openCard(1)).details.type("same", cx);
  await tasks.changeTask(1, { details: "same" });
  const card = await openCard(1);
  assert.deepEqual([card.notice, readDraft("card 1")], ["", null]);
});

test("the draft of a plan never covers a new plan with the same number", () => {
  openPlanOf(7).subtasks[0].details.type("for the old plan", cx);
  world.props = { ...world.props, task: { ...world.props.task, plan: [{ ...plan[0], title: "Another" }] } };
  const dialog = new PlanDialog();
  dialog.init(cx);
  assert.deepEqual([dialog.values().map((part) => part.title), dialog.isBack, readDraft("plan 7")], [["Another"], false, null]);
});

test("a double click doesn't discard a plan", () => {
  const dialog = openPlanOf(7);
  dialog.subtasks[0].details.type("mine", cx);
  press(dialog.render(), "discard-draft", cx);
  press(dialog.render(), "discard-draft", cx, { click_count: 2 });
  assert.ok(readDraft("plan 7"));
});

test("a room message that couldn't be saved comes back to its room, before what was typed since", async () => {
  await rooms.createRoom("team", ["ana", "bia"]);
  await rooms.createRoom("other", ["ana", "bia"]);
  await rooms.readRooms();
  selectRoom("team");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  await query`create trigger refuse before insert on room_messages begin select raise(abort, 'no'); end`;
  room.send("important", cx);
  room.message.type("newer", cx);
  room.render(cx);
  selectRoom("other");
  await draw(room);
  assert.equal(world.notified.length, 1);
  assert.deepEqual([room.message.value(), readDraft("room team")], ["", "important\nnewer"]);
  selectRoom("team");
  await draw(room);
  room.send("again", cx);
  await rest();
  assert.equal(room.message.value(), "again");
  atEnd(room.message);
});

test("an answer that failed comes back to its conversation", async () => {
  selectBot("ana");
  const chat = openChat();
  await draw(chat);
  let fail;
  chat.questions.answer = (_bot, _asked, _index, _text, _cx, onFailure) => {
    fail = onFailure;
  };
  chat.answer({ name: "ana" }, null, 0, "my answer", cx);
  selectBot("bia");
  await draw(chat);
  fail();
  assert.deepEqual([chat.message.value(), readDraft("chat ana")], ["", "my answer"]);
  selectBot("ana");
  await draw(chat);
  assert.equal(chat.message.value(), "my answer");
  chat.answer({ name: "ana" }, null, 0, null, cx);
  fail();
  assert.equal(chat.message.value(), "my answer");
  chat.answer({ name: "ana" }, null, 0, "again", cx);
  fail();
  assert.equal(chat.message.value(), "again\nmy answer");
  atEnd(chat.message);
});

test("opening another room never copies the text of the one before, even if it draws first", async () => {
  await rooms.createRoom("one", ["ana", "bia"]);
  await rooms.createRoom("two", ["ana", "bia"]);
  await rooms.readRooms();
  selectRoom("one");
  saveDraft("room one", "for one");
  saveDraft("room two", "for two");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  selectRoom("two");
  const late = [];
  const slow = { ...cx, spawn: (work) => late.push(work) };
  room.render(slow);
  room.render(slow);
  late.forEach((work) => work(cx));
  await rest();
  room.render(cx);
  assert.deepEqual([room.message.value(), readDraft("room one"), readDraft("room two")], ["for two", "for one", "for two"]);
});

for (const [kind, select, open] of [["conversation", selectBot, openChat], ["room", selectRoom, () => {
  const room = new RoomChat();
  room.init(cx);
  return room;
}]]) {
  test(`going to another ${kind} and back very fast mixes no text`, async () => {
    const [one, two] = kind === "room" ? ["one", "two"] : ["ana", "bia"];
    const keyOf = (name) => `${kind === "room" ? "room" : "chat"} ${name}`;
    if (kind === "room") {
      for (const name of [one, two]) await rooms.createRoom(name, ["ana", "bia"]);
      await rooms.readRooms();
    }
    select(one);
    saveDraft(keyOf(one), "for one");
    saveDraft(keyOf(two), "for two");
    const view = open();
    await draw(view);
    const late = [];
    const slow = { ...cx, spawn: (work) => late.push(work) };
    for (const name of [two, one, two, one]) {
      select(name);
      view.render(slow);
      view.render(slow);
    }
    for (const work of late) {
      work(cx);
      view.render(slow);
    }
    await rest();
    view.render(cx);
    assert.deepEqual([view.message.value(), readDraft(keyOf(one)), readDraft(keyOf(two))], ["for one", "for one", "for two"]);
    select(two);
    await draw(view);
    assert.deepEqual([view.message.value(), readDraft(keyOf(one))], ["for two", "for one"]);
  });
}

test("a plan that ends its save after another one opened erases only its own draft", async () => {
  world.shared["bots.profiles"] = { bia: { reports_to: "ana" } };
  const dialog = openPlanOf(7);
  let end;
  dialog.finish(() => new Promise((resolve) => (end = resolve)), cx);
  openPlanOf(8).subtasks[0].details.type("other plan", cx);
  end();
  await rest();
  assert.ok(readDraft("plan 8"));
});

test("a new card that ends its save keeps the draft of the next new card", async () => {
  const first = await openCard(null);
  first.title.type("First", cx);
  let end;
  first.finish(() => new Promise((resolve) => (end = resolve)), null, cx);
  const second = await openCard(null);
  second.title.type("Second", cx);
  end();
  await rest();
  assert.equal(readDraft("card new").changes.title, "Second");
});

test("what was typed in the same card during the save leaves no draft", async () => {
  const card = await openCard(null);
  card.title.type("First", cx);
  let end;
  card.finish(() => new Promise((resolve) => (end = resolve)), null, cx);
  card.title.type("First again", cx);
  end();
  await rest();
  assert.equal(readDraft("card new"), null);
});

test("a new card that couldn't be saved keeps the draft of the next new card", async () => {
  const first = await openCard(null);
  first.title.type("First", cx);
  let fail;
  first.finish(() => new Promise((_resolve, reject) => (fail = reject)), null, cx);
  const second = await openCard(null);
  second.title.type("Second", cx);
  fail(new Error("no"));
  await rest();
  assert.equal(readDraft("card new").changes.title, "Second");
});

const atEnd = (field) => assert.deepEqual(field.selected_range(), { start: field.value().length, end: field.value().length });

test("text that comes back to a chat or a room has the cursor at its end", async () => {
  await rooms.createRoom("crew", ["ana", "bia"]);
  saveDraft("chat ana", "half a thought 😀");
  saveDraft("room crew", "for the room");
  selectBot("ana");
  const chat = openChat();
  await draw(chat);
  atEnd(chat.message);
  selectRoom("crew");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  assert.equal(room.message.value(), "for the room");
  atEnd(room.message);
});

test("text that comes back to the windows of a card and of a plan has the cursor at its end", async () => {
  await tasks.createTask({ title: "Write", details: "old", bot: "ana" });
  await tasks.moveTask(1, "todo", "done");
  const card = await openCard(1);
  card.comment.type("change the end", cx);
  card.edit(cx);
  card.details.type("mine", cx);
  const next = await openCard(1);
  [next.details, next.comment].forEach(atEnd);
  const dialog = openPlanOf(7);
  dialog.subtasks[0].details.type("mine", cx);
  const again = openPlanOf(7);
  again.subtasks.forEach(({ title, details, condition }) => [title, details, condition].forEach(atEnd));
});

test("opening a chat or a room fills the field only after the drawing", async () => {
  await rooms.createRoom("crew", ["ana", "bia"]);
  saveDraft("chat ana", "for ana");
  saveDraft("room crew", "for the room");
  selectBot("ana");
  const chat = openChat();
  chat.render(cx);
  assert.equal(chat.message.value(), "");
  selectRoom("crew");
  const room = new RoomChat();
  room.init(cx);
  room.render(cx);
  await rest();
  room.render(cx);
  await rest();
  assert.equal(room.message.value(), "for the room");
});

const sentToRoom = async () => (await query`select text from room_messages order by id`).map(({ text }) => text);
const typing = { ...cx, bind_keys() {} };

test("Enter sends a restored room draft whole, even when it ends in a mention", async () => {
  await rooms.createRoom("crew", ["ana", "bia"]);
  await rooms.readRooms();
  saveDraft("room crew", "ask @ana");
  selectRoom("crew");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  assert.equal(find(room.render(cx), "mentions"), null);
  room.message.enter(typing);
  await rest();
  assert.deepEqual(await sentToRoom(), ["ask @ana"]);
  room.message.type("mail @", typing);
  assert.ok(find(room.render(cx), "mentions"));
});

test("Enter sends whole a message that came back to the room after it failed", async () => {
  await rooms.createRoom("crew", ["ana", "bia"]);
  await rooms.readRooms();
  selectRoom("crew");
  const room = new RoomChat();
  room.init(cx);
  await draw(room);
  await query`create trigger refuse before insert on room_messages begin select raise(abort, 'no'); end`;
  room.send("mail @", cx);
  await rest();
  assert.equal(room.message.value(), "mail @");
  assert.equal(find(room.render(cx), "mentions"), null);
  await query`drop trigger refuse`;
  room.message.enter(typing);
  await rest();
  assert.deepEqual(await sentToRoom(), ["mail @"]);
});

test("an answer that failed comes back to its field of the inbox with the cursor at the end", () => {
  const inbox = new Inbox();
  inbox.init(cx);
  const field = new RoomChat();
  field.init(cx);
  inbox.fields = { ana: field.message };
  inbox.marks = { ana: null };
  inbox.waiting = { items: () => [{ kind: "question", bot: { name: "ana" } }] };
  inbox.questions = { freeOption: () => 0, asked: () => null, answer: (_bot, _asked, _option, _text, _cx, onFailure) => onFailure() };
  inbox.write("ana", "my answer", cx);
  assert.equal(field.message.value(), "my answer");
  atEnd(field.message);
});
