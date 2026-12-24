import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { cleanUp, cx, prepare, run, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { noteFor } = await import(base + "board.js");
const { BotsChat } = await import(base + "chat.js");
const { changeBot } = await import(base + "handoff.js");
const { RoomCourier } = await import(base + "courier.js");
const { query } = await import(base + "database.js");
const { reserveBot, sendUnlessTextWaits } = await import(base + "direct-messages.js");
const { MessageCourier } = await import(base + "message-courier.js");
const { Questions } = await import(base + "questions.js");
const { waysToStop } = await import(base + "stops.js");
const { requestStatus } = await import(base + "requests.js");
const { createRoom, postMessage } = await import(base + "rooms.js");
const { createTask, readTasks, startTask } = await import(base + "tasks.js");
const { interruptBot, pressStop, readBot, saveAgent } = await import(base + "team.js");
const { canSendTo, mayHoldStopped } = await import(base + "unsent-text.js");
const { roomWaitOf, waitOf, wayToContinue } = await import(base + "waits.js");

const realNow = Date.now;
const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = (name = "writer") => world.hc.filter(([command, ...args]) => command === "send" && args.includes(`t-${name}`)).map((args) => args.at(-1));
const mine = { kind: "mine", text: "Stopped text" };
let ahead = 0;
let courier;
let box;

function answer([command, ...args]) {
  if (command === "interrupt") {
    world.bots.writer = "idle";
    box = mine.text;
    return { stdout: JSON.stringify({ outcome: "stopped", key: "esc" }) };
  }
  if (command === "send" && args.includes("t-writer")) {
    world.bots.writer = "working";
    const text = `${box}${args.at(-1)}`;
    box = "";
    appendFileSync(`${transcript()}/s.jsonl`, `${JSON.stringify({ type: "user", uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: text } })}\n`);
  }
  return null;
}

async function advance(seconds = 6) {
  ahead += seconds * 1000;
  courier.followStarts(cx);
  await courier.advance();
  await settle();
}

async function stop(agent = "devin", item = mine) {
  world.bots.writer = "working";
  await interruptBot({ ...readBot("writer"), agent }, () => item);
}

async function queueCard() {
  await createTask({ title: "Next work", details: "the page", bot: "writer" });
  await startTask(1, "todo");
}

beforeEach(async () => {
  await prepare();
  mkdirSync(transcript(), { recursive: true });
  ahead += 60000;
  Date.now = () => realNow() + ahead;
  box = "";
  world.answerHc = answer;
  courier = new RoomCourier();
  courier.init(cx);
});

afterEach(() => {
  Date.now = realNow;
  Object.assign(world, { answerHc: null, addresses: null });
  cleanUp();
});

for (const agent of ["devin", "droid"]) {
  test(`${agent}: after a stop the queue waits for the button, and then goes out alone, once`, async () => {
    await queueCard();
    await stop(agent);
    await advance();
    await advance(60);
    assert.deepEqual([sent(), box], [[], mine.text]);
    assert.equal(noteFor((await readTasks())[0], readBot("writer")), "Waiting: the message that you stopped may be in the text box of writer");
    assert.equal(wayToContinue("writer").label, "The box is clean");
    box = "";
    wayToContinue("writer").press();
    await advance();
    await advance();
    assert.equal(sent().length, 1);
    assert.doesNotMatch(sent()[0], /Stopped text/);
  });

  test(`${agent}: a stop in the chat holds the queue whoever wrote the work, also after the answer began`, async () => {
    await saveAgent("writer", agent);
    const ways = {
      nothing: [],
      user: [{ kind: "mine", text: "Hello" }],
      "a room, a card or another bot": [{ kind: "event", received: true, title: "Message from planner" }],
      "a bot that answers": [{ kind: "mine", text: "Hello" }, { kind: "reply", text: "Half" }],
    };
    for (const [way, items] of Object.entries(ways)) {
      const chat = new BotsChat();
      chat.init(cx, new Questions());
      Object.assign(chat, { name: "writer", items });
      world.bots.writer = "working";
      await chat.interrupt(readBot("writer"));
      assert.equal(mayHoldStopped("writer"), true, way);
      wayToContinue("writer").press();
      assert.equal(mayHoldStopped("writer"), false, way);
    }
  });

  test(`${agent}: the button isn't there while the bot works, also with a stop that never ends`, async () => {
    await saveAgent("writer", agent);
    world.onHc = ([command]) => (command === "interrupt" ? new Promise(() => {}) : null);
    world.bots.writer = "working";
    interruptBot(readBot("writer"), () => mine);
    await settle();
    assert.equal(mayHoldStopped("writer"), true);
    assert.equal(wayToContinue("writer"), null);
    world.bots.writer = "idle";
    const drawn = wayToContinue("writer");
    world.bots.writer = "working";
    drawn.press();
    assert.equal(mayHoldStopped("writer"), true, "a press on a button drawn before the bot worked");
    world.bots.writer = "idle";
    wayToContinue("writer").press();
    assert.equal(mayHoldStopped("writer"), false);
    world.onHc = null;
  });

  test(`${agent}: a second message that wasn't read holds the queue again after the button`, async () => {
    await saveAgent("writer", agent);
    await stop(agent);
    wayToContinue("writer").press();
    await stop(agent, { kind: "reply", text: "Half" });
    assert.equal(mayHoldStopped("writer"), true);
  });

  test(`${agent}: a stop while the app checks the box keeps the message from going out`, async () => {
    await saveAgent("writer", agent);
    world.bots.writer = "working";
    assert.equal(await canSendTo(readBot("writer")), true);
    const checking = canSendTo(readBot("writer"));
    const sending = sendUnlessTextWaits(reserveBot("writer"), "Hello");
    assert.equal(mayHoldStopped("writer"), false);
    await pressStop(readBot("writer"));
    assert.deepEqual([await checking, await sending, sent()], [false, null, []]);
  });

  test(`${agent}: Stop again holds the box after the button`, async () => {
    await saveAgent("writer", agent);
    world.answerHc = ([command]) => (command === "interrupt" ? { stdout: JSON.stringify({ outcome: "still_working" }) } : null);
    await stop(agent);
    world.bots.writer = "idle";
    wayToContinue("writer").press();
    world.bots.writer = "working";
    await waysToStop("writer")[0].press();
    assert.equal(mayHoldStopped("writer"), true);
  });

  test(`${agent}: two stops together go on holding, whichever ends first`, async () => {
    const answers = [];
    world.onHc = ([command]) => (command === "interrupt" ? new Promise((resolve) => answers.push(resolve)) : null);
    const stops = [stop(agent), stop(agent, null)];
    while (answers.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
    for (const index of [1, 0]) {
      answers[index]();
      await stops[index];
      assert.equal(mayHoldStopped("writer"), true);
    }
    world.onHc = null;
  });

  test(`${agent}: a change of agent that fails after it stopped the bot keeps the box waiting`, async () => {
    await saveAgent("writer", agent);
    world.answerHc = ([command]) => (command === "kill" ? { code: 1, stdout: "", stderr: "no" } : null);
    world.bots.writer = "working";
    await assert.rejects(changeBot(readBot("writer"), "claude", {}, true));
    assert.equal(mayHoldStopped("writer"), true);
  });

  test(`${agent}: two queued messages go out in order, once each, after the button`, async () => {
    await saveAgent("writer", agent);
    await stop(agent);
    await query`insert into bot_messages (sender, receiver, text) values ('planner', 'writer', 'First one'), ('planner', 'writer', 'Second one')`;
    const messages = new MessageCourier(() => false);
    const look = async () => {
      ahead += 6000;
      messages.follow(cx);
      await settle();
    };
    await look();
    assert.deepEqual(sent(), []);
    box = "";
    wayToContinue("writer").press();
    for (let count = 0; count < 4; count += 1) {
      await look();
      world.bots.writer = "idle";
    }
    assert.deepEqual(sent().map((text) => text.match(/First one|Second one/)[0]), ["First one", "Second one"]);
  });
}

test("nothing goes out while the app still waits for the result of the stop", async () => {
  let finish;
  world.onHc = ([command]) => {
    if (command !== "interrupt") return null;
    world.bots.writer = "idle";
    return new Promise((resolve) => (finish = resolve));
  };
  await queueCard();
  const stopping = stop();
  while (!finish) await new Promise((resolve) => setTimeout(resolve, 5));
  await advance();
  assert.deepEqual(sent(), []);
  finish();
  world.onHc = null;
  await stopping;
  await advance();
  assert.deepEqual(sent(), []);
});

test("a stop that fails also holds the queue, because the key may have arrived", async () => {
  world.answerHc = ([command]) => (command === "interrupt" ? { code: 1, stdout: "", stderr: "gone" } : null);
  await stop();
  assert.equal(mayHoldStopped("writer"), true);
});

test("Claude Code goes on as before", async () => {
  await stop("claude");
  assert.deepEqual([mayHoldStopped("writer"), waitOf("writer")], [false, null]);
});

test("the wait goes on after Herdr closes and opens, and ends with a new terminal", async () => {
  await queueCard();
  await stop();
  world.shared = JSON.parse(JSON.stringify(world.shared));
  courier = new RoomCourier();
  courier.init(cx);
  world.bots.writer = "offline";
  courier.followStarts(cx);
  assert.equal(mayHoldStopped("writer"), true);
  world.bots.writer = "idle";
  await advance();
  assert.deepEqual(sent(), []);
  world.addresses = { writer: "t-new" };
  courier.followStarts(cx);
  assert.equal(mayHoldStopped("writer"), false);
});

test("the other bots go on receiving, and the room says why one waits", async () => {
  await createRoom("team", ["writer", "planner"]);
  await stop();
  await postMessage("team", "", "Hello", 0, ["writer", "planner"]);
  await advance();
  assert.deepEqual([sent().length, sent("planner").length], [0, 1]);
  assert.equal(roomWaitOf("writer"), "Waiting: the message that you stopped may be in its text box");
});

test("the chat has the reason and both buttons", async () => {
  await stop();
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  const [drawn] = chat.terminalNotices(readBot("writer"));
  assert.match(texts(drawn).join(" "), /The message that you stopped may be in the text box of writer/);
  assert.ok(find(drawn, "open-waiting-terminal"));
  press(drawn, "continue-terminal", cx);
  assert.deepEqual([mayHoldStopped("writer"), chat.terminalNotices(readBot("writer"))], [false, []]);
  assert.match(requestStatus("writer", "stopped", "idle"), /^Waits: the message that you stopped/);
});

test("a message of another bot waits, and its sender learns why", async () => {
  await stop();
  await query`insert into bot_messages (sender, receiver, text, state) values ('planner', 'writer', 'Hello', 'waiting')`;
  const messages = new MessageCourier(() => false);
  messages.follow(cx);
  await settle();
  assert.deepEqual([(await query`select wait from bot_messages`)[0].wait, sent()], ["stopped", []]);
  wayToContinue("writer").press();
  ahead += 6000;
  messages.follow(cx);
  await settle();
  assert.equal(sent().length, 1);
});
