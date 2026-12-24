import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { card, cleanUp, cx, prepare } from "./support/command.mjs";
import { rest } from "./support/rest.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { Conversation } = await import(base + "conversation.js");
const { Questions } = await import(base + "questions.js");
const { createRoom } = await import(base + "rooms.js");
const { savePrefix } = await import(base + "card-keys.js");
const { startTask } = await import(base + "tasks.js");
const { query } = await import(base + "database.js");
const { selectBot, selectRoom } = await import(base + "team.js");
const { followWidth, inboxCovers, isInboxOpen, isShown, openView, showView, viewButtons } = await import(base + "views.js");

let timers;
let notified;
let isDrawing = false;
const host = {
  ...cx,
  notify(target) {
    if (isDrawing) throw new Error("cx.notify(entity) is not allowed during the `render` phase");
    notified.push(target ?? "conversation");
  },
  spawn: (work) => cx.spawn(() => work(host)),
  timer: { every: (time, run) => timers.push([time, run]), after() {} },
};
const inboxHost = { ...host, notify: () => notified.push("inbox itself") };
const tick = () => timers.filter(([time]) => time === 300).forEach(([, run]) => run(host));
const callOf = (element, name) => element.node.calls.find(([key]) => key === name)?.[1];
const hasInbox = (drawn) => Boolean(find(drawn, "inbox-panel"));
const hasScreen = (drawn) => Boolean(find(drawn, "screen"));

function open(shared = {}) {
  timers = [];
  notified = [];
  Object.assign(world.shared, { "bots.view": "chat", "bots.selected": "writer", ...shared });
  const conversation = new Conversation();
  conversation.init(host);
  return conversation;
}

function draw(conversation) {
  isDrawing = true;
  conversation.render(host);
  isDrawing = false;
}

const inboxOf = (conversation) => conversation.inbox.screen.inbox;

async function until(isReady) {
  for (let tries = 0; tries < 12000 && !isReady(); tries += 1) await new Promise((done) => setTimeout(done, 5));
  assert.ok(isReady());
}

beforeEach(prepare);
afterEach(rest);
after(cleanUp);

test("the icon opens the Inbox beside the chat, and closes it", () => {
  const conversation = open();
  assert.deepEqual([hasScreen(conversation.render(host)), hasInbox(conversation.render(host))], [true, false]);
  press(conversation.render(host), "toggle-inbox", host);
  const drawn = conversation.render(host);
  assert.deepEqual([hasScreen(drawn), hasInbox(drawn), openView()], [true, true, "chat"]);
  assert.deepEqual(callOf(find(drawn, "inbox-panel"), "w"), [360]);
  press(drawn, "toggle-inbox", host);
  assert.equal(hasInbox(conversation.render(host)), false);
});

const places = {
  chat: { "bots.view": "chat" },
  "chat without a bot": { "bots.view": "chat", "bots.selected": null, "bots.agents": {} },
  room: { "bots.view": "chat", "bots.selected": "#team" },
  team: { "bots.view": "team" },
  board: { "bots.view": "board" },
  settings: { "bots.view": "settings" },
};
for (const [place, shared] of Object.entries(places)) {
  test(`the same button opens and closes the Inbox: ${place}`, async () => {
    if (place === "room") await createRoom("team", ["writer", "planner"]);
    const conversation = open({ ...shared, "bots.inboxCount": 3 });
    const button = () => find(conversation.render(host), "toggle-inbox");
    assert.deepEqual([texts(button()), callOf(button(), "accessibility_label")], [["3"], ["Inbox, 3 waiting"]]);
    assert.equal(find(conversation.render(host), "toggle-pin"), null);
    press(conversation.render(host), "toggle-inbox", host);
    assert.equal(hasInbox(conversation.render(host)), true);
    press(conversation.render(host), "toggle-inbox", host);
    assert.equal(hasInbox(conversation.render(host)), false);
    world.shared["bots.inboxCount"] = 0;
    assert.deepEqual([texts(button()), callOf(button(), "accessibility_label")], [[], ["Inbox"]]);
    world.shared["bots.inboxCount"] = 12;
    assert.deepEqual(texts(button()), ["9+"]);
  });
}

test("the foot of the list has no Inbox button", () => {
  assert.deepEqual(["chat", "team", "board", "settings", "inbox"].filter((id) => find(viewButtons()[0], `view-${id}`)), ["chat", "team", "board", "settings"]);
});

test("the panel stays as it was left when the app opens again", () => {
  open({ "bots.inbox": true });
  assert.equal(hasInbox(open().render(host)), true);
  world.shared["bots.inbox"] = false;
  assert.equal(hasInbox(open().render(host)), false);
});

test("who had the Inbox as the open view finds the chat with the panel", () => {
  const drawn = open({ "bots.view": "inbox" }).render(host);
  assert.deepEqual([openView(), hasScreen(drawn), hasInbox(drawn)], ["chat", true, true]);
  showView("board");
  assert.deepEqual([openView(), isInboxOpen()], ["board", true]);
  showView("chat");
  press(open().render(host), "toggle-inbox", host);
  assert.deepEqual([openView(), isInboxOpen()], ["chat", false]);
});

test("in a narrow window only the Inbox is drawn, with a button that closes it", () => {
  const conversation = open({ "bots.inbox": true });
  callOf(conversation.render(host), "on_size_change")[0]({ width: 700, height: 900 }, host);
  const drawn = conversation.render(host);
  assert.deepEqual([hasScreen(drawn), hasInbox(drawn), isShown("chat")], [false, true, false]);
  press(conversation.inbox.render(inboxHost), "close-inbox", inboxHost);
  const closed = conversation.render(host);
  assert.deepEqual([hasScreen(closed), hasInbox(closed), isShown("chat")], [true, false, true]);
});

test("the width of the chat counts without the zoom, and the limit does not flicker", () => {
  const conversation = open({ "bots.inbox": true });
  const resize = (width) => {
    callOf(conversation.render(host), "on_size_change")[0]({ width, height: 900 }, host);
    return inboxCovers();
  };
  assert.deepEqual([840, 839, 841, 859, 860, 841, 840, 839].map(resize), [false, true, true, true, false, false, false, true]);
  world.settings = { zoom: 2 };
  assert.deepEqual([1700, 1720].map(resize), [true, false]);
  world.settings = {};
});

test("going to another screen closes the Inbox only when it covers", () => {
  const moves = [() => selectBot("planner"), () => selectRoom("team"), () => selectBot("writer"), () => showView("board"), () => showView("chat")];
  moves.forEach((move) => {
    open({ "bots.inbox": true, "bots.inboxCovers": false });
    move();
    assert.equal(isInboxOpen(), true);
    open({ "bots.inbox": true, "bots.inboxCovers": true });
    move();
    assert.equal(isInboxOpen(), false);
  });
});

test("a drawing of the conversation asks the open Inbox for a new one, and only then", async () => {
  const conversation = open();
  draw(conversation);
  await new Promise((done) => setTimeout(done, 20));
  assert.ok(!notified.includes(conversation.inbox));
  world.shared["bots.inbox"] = true;
  draw(conversation);
  await until(() => notified.includes(conversation.inbox));
});

test("the screen that stops halfway is the only one tried again", () => {
  const conversation = open({ "bots.inbox": true });
  conversation.render(host);
  const inbox = inboxOf(conversation);
  const { body } = inbox;
  inbox.body = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => conversation.inbox.render(inboxHost));
  assert.deepEqual([conversation.unfinished, conversation.inbox.screen.unfinished], [false, true]);
  inbox.body = body;
  inbox.waiting.version = "read";
  tick();
  assert.equal(inbox.waiting.version, null);
  conversation.inbox.render(inboxHost);
  conversation.chat.header = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => conversation.render(host));
  assert.deepEqual([conversation.unfinished, conversation.inbox.screen.unfinished], [true, false]);
});

test("a closed Inbox asks for no drawing", () => {
  const conversation = open();
  conversation.inbox.screen.unfinished = true;
  tick();
  assert.deepEqual(notified, []);
});

test("an answer being typed stays when the Inbox closes and when it covers", () => {
  const conversation = open({ "bots.inbox": true });
  const inbox = inboxOf(conversation);
  world.bots.scout = "blocked";
  world.shared["bots.agents"].scout = "claude";
  inbox.questions.follow = () => ({ text: "Run it?", options: [{ label: "Type something", free: true }] });
  inbox.waiting.items = () => [{ kind: "question", id: "question-scout", bot: { name: "scout", status: "blocked" }, since: 0, tasks: [] }];
  press(conversation.inbox.render(inboxHost), "write-scout", inboxHost);
  inbox.fields.scout.type("half an answer", inboxHost);
  world.shared["bots.inbox"] = false;
  conversation.render(host);
  world.shared["bots.inbox"] = true;
  followWidth(700);
  conversation.render(host);
  assert.ok(find(conversation.inbox.render(inboxHost), "field-scout"));
  assert.equal(inbox.fields.scout.value(), "half an answer");
});

test("an end that was in view stays in view when the panel opens, and another place does not move", () => {
  for (const following of [true, false]) {
    const conversation = open();
    conversation.render(host);
    const { rows } = conversation.chat;
    let asked = 0;
    Object.assign(rows, { isOnScreen: true, isFollowing: () => following, goToEnd: () => (asked += 1) });
    world.shared["bots.inbox"] = !isInboxOpen();
    conversation.render(host);
    conversation.render(host);
    assert.equal(asked, following ? 1 : 0);
    world.shared["bots.inbox"] = false;
  }
});

test("the end is still in view after the window grows and the Inbox stops covering the chat", () => {
  const conversation = open({ "bots.inbox": true, "bots.inboxCovers": true });
  conversation.render(host);
  let asked = 0;
  Object.assign(conversation.chat.rows, { isOnScreen: true, isFollowing: () => true, goToEnd: () => (asked += 1) });
  followWidth(900);
  conversation.render(host);
  assert.equal(asked, 1);
});

test("messages that wait are still sent while the Inbox covers the chat", () => {
  const conversation = open({ "bots.inbox": true, "bots.inboxCovers": true });
  let delivered = 0;
  conversation.chat.deliverWaiting = () => (delivered += 1);
  conversation.render(host);
  assert.equal(delivered, 1);
});

test("an answer given in one screen shows in the other, when it starts and when it ends", async () => {
  let refreshed = 0;
  const questions = new Questions(() => (refreshed += 1));
  const bot = { name: "scout", address: "t-scout", status: "blocked", since: 1, action: "x", folder: "" };
  const asked = { signature: "gone", options: [{ label: "Yes" }] };
  questions.entries.set("scout", { key: "", read: true, question: asked, proof: "whole" });
  world.screen = () => "nothing";
  questions.answer(bot, asked, 0, null, cx);
  assert.equal(refreshed, 1);
  await until(() => refreshed === 2);
  world.screen = null;
});

test("both screens hear about a question that only one of them read", async () => {
  let refreshed = 0;
  let read = 0;
  const questions = new Questions(() => (refreshed += 1));
  const bot = { name: "scout", address: "t-scout", status: "blocked", since: 1, action: "x", folder: "" };
  world.screen = () => "─".repeat(20) + "\n Run it?\n\n ❯ 1. Yes\n   2. No\n\n Enter to confirm\n";
  questions.follow(bot, cx);
  questions.follow(bot, cx, () => (read += 1));
  await until(() => refreshed);
  assert.deepEqual([read, refreshed], [1, 1]);
  world.screen = null;
});

test("the Inbox shows the key of a card that needs the user", async () => {
  await savePrefix("GUILD");
  await card();
  await startTask(1, "todo");
  await query`update task_runs set state = 'failed', problem = 'Broke' where state = 'waiting'`;
  const conversation = open();
  press(conversation.render(host), "toggle-inbox", host);
  await until(() => {
    draw(conversation);
    return texts(conversation.render(host)).includes("GUILD-1");
  });
});
