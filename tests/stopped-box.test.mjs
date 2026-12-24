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
const { RoomCourier } = await import(base + "courier.js");
const { query } = await import(base + "database.js");
const { MessageCourier } = await import(base + "message-courier.js");
const { Questions } = await import(base + "questions.js");
const { requestStatus } = await import(base + "requests.js");
const { createRoom, postMessage } = await import(base + "rooms.js");
const { createTask, readTasks, startTask } = await import(base + "tasks.js");
const { interruptBot, readBot } = await import(base + "team.js");
const { mayHoldStopped } = await import(base + "unsent-text.js");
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

  test(`${agent}: a stop with nothing that can come back holds nothing`, async () => {
    for (const item of [null, { kind: "reply", text: "Half" }]) {
      await stop(agent, item);
      assert.equal(mayHoldStopped("writer"), false);
    }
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

test("a stop that fails holds nothing new, and keeps what already waited", async () => {
  world.answerHc = ([command]) => (command === "interrupt" ? { code: 1, stdout: "", stderr: "gone" } : null);
  await stop();
  assert.equal(mayHoldStopped("writer"), false);
  world.answerHc = answer;
  await stop();
  await stop("devin", null);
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
