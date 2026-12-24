import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { BotsChat } = await import("../mods/bots/chat.js");
const { Questions } = await import("../mods/bots/questions.js");
const { answerQuestion, parseQuestion } = await import("../mods/bots/question.js");
const { readBot } = await import("../mods/bots/team.js");
const { descriptionRequest } = await import("../mods/bots/description.js");
const { isHeldByFailed, shownState } = await import("../mods/bots/direct-messages.js");
const { isHeld, isResting } = await import("../mods/bots/bot-lock.js");
const { find, press, texts } = await import("gpui-kit");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    const run = work(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {}, after() {} },
};
const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/editor`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const question = (chosen) => ["─".repeat(20), " Ask · Color", " Which color?", ...["Red", "Blue", "Type something else"].map((label, index) => ` ${index === chosen ? "❯" : " "} ${index + 1}. ${label}`)].join("\n");
let chat;
async function deliver(text) {
  chat.enqueue("editor", text, null);
  chat.deliverWaiting(cx);
  await Promise.all(pending.splice(0));
}

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  mkdirSync(transcript(), { recursive: true });
  Object.assign(world, {
    shared: { "bots.agents": { editor: "claude" } },
    bots: { editor: "idle" },
    hc: [],
    onHc: null,
    failedHc: null,
    screen: null,
    notified: [],
    props: { botsRoot: "~/botz" },
  });
  chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = "editor";
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a message that ends with a name gets one space, so that Enter sends it", async () => {
  for (const text of ["ask @nilo", "@nilo", "first line\n@nilo", "see @docs/guide.md", "see @docs/", "/compact keep @nilo"]) {
    world.hc = [];
    await deliver(text);
    assert.deepEqual(sent(), [`${text} `]);
  }
});
test("any other message goes exactly as it was written", async () => {
  for (const text of ["ask nilo", "@nilo, look", "write to a@b.co", "@", "/compact", "/cost", "two\nlines"]) {
    world.hc = [];
    await deliver(text);
    assert.deepEqual(sent(), [text]);
  }
});
test("the message leaves the pending list when it appears in the conversation, with or without the space", async () => {
  for (const ending of ["", " "]) {
    await deliver("ask @nilo");
    assert.deepEqual(chat.outgoingOf("editor").map(({ text, state }) => [text, state]), [["ask @nilo", "sent"]]);
    appendFileSync(`${transcript()}/s.jsonl`, `${JSON.stringify({ type: "user", uuid: `u${ending.length}`, timestamp: new Date().toISOString(), message: { content: `ask @nilo${ending}` } })}\n`);
    await chat.load("editor", cx);
    assert.deepEqual(chat.outgoingOf("editor"), []);
  }
  assert.equal(chat.items.filter((item) => item.kind === "mine").length, 2);
});
test("an answer to a question that ends with a name is sent as it was written", async () => {
  let chosen = 0;
  let answered = false;
  world.screen = () => (answered ? "❯ " : question(chosen));
  world.onHc = ([name, ...rest]) => {
    if (name === "keys") chosen += rest.filter((key) => key === "down").length;
    if (name === "send") answered = true;
  };
  await answerQuestion(readBot("editor"), parseQuestion(question(0)), 2, "ask @nilo");
  assert.deepEqual(world.hc.find(([name]) => name === "send"), ["send", "--force", "--json", "--", "t-editor", "ask @nilo"]);
});

const states = () => chat.outgoingOf("editor").map(({ text, state }) => [text, state]);
async function tick(times = 3) {
  for (const _time of Array(times).keys()) {
    chat.deliverWaiting(cx);
    await Promise.all(pending.splice(0));
  }
}
async function failFirst() {
  world.failedHc = "send";
  await deliver("first");
  world.failedHc = null;
  chat.enqueue("editor", "second", null);
  chat.enqueue("editor", "third", null);
  await tick();
}
const rowOf = (text) => {
  const message = chat.outgoingOf("editor").find((candidate) => candidate.text === text);
  return { message, row: chat.pending(readBot("editor"), message) };
};
const heldLabel = "Waits for the message above, which may not have arrived";
const pressOn = (text, action) => {
  const { message, row } = rowOf(text);
  press(row, `${action}-${message.id}`, cx);
};

test("after a failed message the next ones wait and say why", async () => {
  await failFirst();
  assert.deepEqual(sent(), ["first"]);
  assert.deepEqual(states(), [["first", "failed"], ["second", "waiting"], ["third", "waiting"]]);
  assert.ok(texts(rowOf("first").row).includes("May not have arrived"));
  for (const text of ["second", "third"]) {
    assert.ok(texts(rowOf(text).row).includes(heldLabel));
    assert.ok(!find(rowOf(text).row, `remove-${rowOf(text).message.id}`));
  }
});
test("removing the failed message sends the next ones once, in order", async () => {
  await failFirst();
  pressOn("first", "remove");
  assert.ok(texts(rowOf("second").row).includes("Will be delivered when the bot is ready"));
  await tick(5);
  assert.deepEqual(sent(), ["first", "second", "third"]);
  assert.deepEqual(states(), [["second", "sent"], ["third", "sent"]]);
});
test("trying the failed message again sends it first and then the next ones", async () => {
  await failFirst();
  pressOn("first", "retry");
  assert.ok(texts(rowOf("second").row).includes("Will be delivered when the bot is ready"));
  await tick(5);
  assert.deepEqual(sent(), ["first", "first", "second", "third"]);
  assert.deepEqual(states(), [["first", "sent"], ["second", "sent"], ["third", "sent"]]);
});
test("a message that fails again holds the next ones again", async () => {
  await failFirst();
  pressOn("first", "retry");
  world.failedHc = "send";
  await tick(5);
  assert.deepEqual(sent(), ["first", "first"]);
  assert.ok(texts(rowOf("second").row).includes(heldLabel));
});
test("a failed message to one bot doesn't hold the messages to another", async () => {
  Object.assign(world, { bots: { editor: "idle", other: "idle" } });
  world.shared["bots.agents"].other = "claude";
  mkdirSync(`${world.home}/botz/other`);
  await failFirst();
  chat.enqueue("other", "hello", null);
  await tick();
  assert.deepEqual(sent(), ["first", "hello"]);
});
test("only a message that waits after a failed one is held", () => {
  const messages = ["waiting", "failed", "sent", "waiting", "unsent"].map((state) => ({ state }));
  assert.deepEqual(messages.map((message) => isHeldByFailed(messages, message)), [false, false, false, true, false]);
});
test("the memory view says that a note waits for a failed message, and forgets a note that was removed", async () => {
  await failFirst();
  const noteField = () => texts(chat.memory.noteField(readBot("editor"), true, chat.outgoingOf("editor"))).join(" ");
  chat.memory.requests.editor = { message: rowOf("second").message, started: false };
  assert.match(noteField(), /Waits for another message, which may not have arrived/);
  chat.memory.requests.editor = { message: rowOf("first").message, started: false };
  assert.match(noteField(), /May not have arrived/);
  pressOn("first", "remove");
  chat.memory.followRequests();
  assert.equal(chat.memory.requests.editor, undefined);
  assert.doesNotMatch(noteField(), /arrived|Sent/);
});
test("the profile says that the request for a description waits for a failed message", async () => {
  await failFirst();
  chat.enqueue("editor", descriptionRequest, null);
  chat.profile.open("editor", cx);
  assert.match(texts(chat.profile.describing(readBot("editor"), true, [], chat.outgoingOf("editor"))).join(" "), /Waits for another message/);
});

const box = (text) => ({ stdout: `${"─".repeat(20)}\n❯ ${text}\n${"─".repeat(20)}` });
const pendingRow = (text) => chat.pending(readBot("editor"), chat.outgoingOf("editor").find((item) => item.text === text));

async function attempt() {
  chat.deliverWaiting(cx);
  await Promise.all(pending.splice(0));
}

for (const status of ["idle", "working"]) {
  test(`direct messages to a bot that is ${status} wait for text not sent in the terminal, say why, and go in order`, async () => {
    world.bots.editor = status;
    world.paint = () => box("half a text");
    chat.enqueue("editor", "first", null);
    chat.enqueue("editor", "second", null);
    await attempt();
    await attempt();
    assert.deepEqual([sent(), chat.outgoingOf("editor").map(({ state, sentAt }) => [state, sentAt])], [[], [["waiting", 0], ["waiting", 0]]]);
    assert.deepEqual([isHeld("editor"), isResting("editor")], [false, false]);
    assert.match(texts(pendingRow("first")).join(" "), /Waits for text not sent in the terminal.*Open terminal/);
    assert.equal(shownState("editor", chat.outgoingOf("editor"), chat.outgoingOf("editor")[0]), "text");
    assert.doesNotMatch(texts(pendingRow("second")).join(" "), /Open terminal/);
    world.paint = () => box("");
    world.shared["bots.texts"] = {};
    await attempt();
    await attempt();
    world.paint = null;
    assert.deepEqual(sent(), ["first", "second"]);
  });
}

test("a direct message says that the box isn't visible, and Continue anyway sends it", async () => {
  world.bots.editor = "idle";
  world.paint = () => ({ stdout: "Select model" });
  world.shared["bots.texts"] = {};
  chat.enqueue("editor", "first", null);
  await attempt();
  world.shared["bots.texts"] = { editor: { ...world.shared["bots.texts"].editor, nextLook: 0 } };
  await attempt();
  assert.deepEqual(sent(), []);
  assert.match(texts(pendingRow("first")).join(" "), /can't see the text box in the terminal.*Continue anyway.*Open terminal/);
  press(pendingRow("first"), `continue-${chat.outgoingOf("editor")[0].id}`, cx);
  await attempt();
  world.paint = null;
  assert.deepEqual(sent(), ["first"]);
});

test("a reading that breaks leaves the bot free and the message not sent", async () => {
  world.paint = () => {
    throw new Error("no perl");
  };
  await deliver("first");
  world.paint = null;
  assert.deepEqual([sent(), chat.outgoingOf("editor")[0].state, isHeld("editor")], [[], "failed", false]);
});

const erased = () => world.hc.filter(([name]) => name === "keys").length;
const stop = () => chat.interrupt(readBot("editor"));

test("Stop doesn't erase the terminal for a message that waits", async () => {
  world.bots.editor = "working";
  world.paint = () => box("half a text");
  chat.enqueue("editor", "first", null);
  await attempt();
  world.paint = () => box("");
  await stop();
  world.paint = null;
  assert.deepEqual([chat.outgoingOf("editor")[0].state, erased()], ["waiting", 0]);
});

test("Stop doesn't erase the terminal while it is read for a message that is about to go", async () => {
  world.bots.editor = "working";
  let finish;
  world.paint = () => new Promise((resolve) => (finish = () => resolve(box("half a text"))));
  chat.enqueue("editor", "first", null);
  chat.deliverWaiting(cx);
  for (let turn = 0; turn < 12000 && !finish; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  world.paint = () => box("");
  await stop();
  const seen = [chat.outgoingOf("editor")[0].state, erased()];
  finish();
  await Promise.all(pending.splice(0));
  world.paint = null;
  assert.deepEqual(seen, ["sending", 0]);
});

for (const [what, screen, times] of [["text not sent", box("half a text"), 0], ["a screen that can't be read", { stdout: "" }, 0], ["an empty box", box(""), 1]]) {
  test(`Stop right after a message left, with ${what} before it, erases ${times ? "the message that came back" : "nothing"}`, async () => {
    await deliver("first");
    world.bots.editor = "working";
    world.paint = () => screen;
    await stop();
    world.paint = null;
    assert.deepEqual([world.hc.filter(([name]) => name === "interrupt").length, erased()], [1, times]);
  });
}
