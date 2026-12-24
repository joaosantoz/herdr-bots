import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
const { MessageCourier } = await import(base + "message-courier.js");
const { Questions } = await import(base + "questions.js");
const { sendText } = await import(base + "sent-texts.js");
const { isStopping, sayBoxIsClean } = await import(base + "stopped-text.js");
const { waysToStop } = await import(base + "stops.js");
const { readTranscript } = await import(base + "transcript.js");
const { requestStatus } = await import(base + "requests.js");
const { createRoom, postMessage } = await import(base + "rooms.js");
const { createTask, readTasks, startTask } = await import(base + "tasks.js");
const { interruptBot, readBot, saveAgent } = await import(base + "team.js");
const { mayHoldStopped, releaseStopped } = await import(base + "unsent-text.js");
const { roomWaitOf, waitOf, wayToContinue } = await import(base + "waits.js");

const realNow = Date.now;
const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = (name = "writer") => world.hc.filter(([command, ...args]) => command === "send" && args.includes(`t-${name}`)).map((args) => args.at(-1));
const folder = () => `${world.home}/botz/writer`;
const droidFile = () => `${world.home}/.factory/sessions/${folder().replaceAll("/", "-")}`;
const devinFile = () => `${world.home}/.local/share/devin/cli`;
const sql = (statement) => execFileSync("sqlite3", [`${devinFile()}/sessions.db`], { input: statement });
const inSql = (value) => `cast(x'${Buffer.from(value).toString("hex")}' as text)`;
const droidLine = (line) => appendFileSync(`${droidFile()}/s.jsonl`, `${JSON.stringify(line)}\n`);
let rows = 0;

function devinRow(message) {
  rows += 1;
  sql(`insert into message_nodes values ('one', ${rows}, ${rows > 1 ? rows - 1 : "null"}, ${inSql(JSON.stringify(message))}, ${Math.floor(Date.now() / 1000)}, '{}'); update sessions set main_chain_id = ${rows};`);
}

function droidMessage(role, content) {
  rows += 1;
  droidLine({ type: "message", id: `m${rows}`, timestamp: new Date(Date.now()).toISOString(), message: { role, content } });
}

const written = {
  devin: {
    request: (content) => devinRow({ role: "user", content, metadata: { is_user_input: true } }),
    work: () => devinRow({ role: "assistant", content: "", tool_calls: [{ id: `c${rows}`, name: "exec" }], metadata: {} }),
    interrupted: () => {},
  },
  droid: {
    request: (text) => droidMessage("user", [{ type: "text", text }]),
    work: () => droidMessage("assistant", [{ type: "tool_use", id: `c${rows}`, name: "Execute", input: { command: "ls" } }]),
    interrupted: () => droidLine({ type: "agent_turn_outcome", turnId: "t", resultKind: "text", reason: "cancelled" }),
  },
};

function openConversations() {
  rows = 0;
  [droidFile(), devinFile()].forEach((path) => mkdirSync(path, { recursive: true }));
  droidLine({ type: "session_start", id: "s", cwd: folder() });
  sql(`create table sessions (id text primary key, working_directory text, last_activity_at integer, main_chain_id integer, hidden integer default 0);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text, unique(session_id, node_id));
    create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
    insert into sessions values ('one', ${inSql(folder())}, 1, null, 0);`);
}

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
  openConversations();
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

  const sendTo = (text) => sendText({ ...readBot("writer"), agent }, text);

  test(`${agent}: a stop after the bot started to answer holds nothing, and before that it waits`, async () => {
    await sendTo("Do this");
    written[agent].request("Do this");
    written[agent].work();
    written[agent].interrupted();
    world.notified = [];
    await stop(agent);
    assert.deepEqual([mayHoldStopped("writer"), world.notified], [false, []]);
    await sendTo("And this");
    await stop(agent);
    assert.equal(mayHoldStopped("writer"), true, "sent, and not in the conversation yet");
    sayBoxIsClean("writer");
    await sendTo("Third");
    written[agent].request("Third");
    written[agent].interrupted();
    await stop(agent);
    assert.equal(mayHoldStopped("writer"), true, "in the conversation, without an answer");
  });

  test(`${agent}: a message sent while the bot works waits after the stop, also when the one before it was read`, async () => {
    await sendTo("First");
    await sendTo("Second");
    written[agent].request("First");
    written[agent].work();
    await stop(agent, { kind: "reply", text: "Half" });
    assert.equal(mayHoldStopped("writer"), true);
  });

  test(`${agent}: a command waits after the stop until the next message is read`, async () => {
    written[agent].request("Before");
    written[agent].work();
    await sendTo("/review");
    await stop(agent, { kind: "reply", text: "Half" });
    assert.equal(mayHoldStopped("writer"), true);
    releaseStopped("writer");
    await sendTo("After");
    written[agent].request("After");
    written[agent].work();
    await stop(agent);
    assert.equal(mayHoldStopped("writer"), false);
  });

  test(`${agent}: a stop in the chat waits for work that came from the user, a room, a card or another bot`, async () => {
    await saveAgent("writer", agent);
    world.answerHc = ([command, ...args]) => {
      if (command === "interrupt") world.bots.writer = "idle";
      if (command === "send" && args.includes("t-writer")) {
        world.bots.writer = "working";
        written[agent].request(args.at(-1));
      }
      return null;
    };
    const ways = {
      user: async () => written[agent].request((await sendTo("Hello"), "Hello")),
      room: async () => {
        await createRoom("team", ["writer", "planner"]);
        await postMessage("team", "", "Hello", 0, ["writer"]);
      },
      card: queueCard,
      bot: () => query`insert into bot_messages (sender, receiver, text) values ('planner', 'writer', 'Hello')`,
    };
    const messages = new MessageCourier(() => false);
    const chat = new BotsChat();
    chat.init(cx, new Questions());
    for (const [way, begin] of Object.entries(ways)) {
      world.bots.writer = "idle";
      world.hc = [];
      await begin();
      if (way === "bot") messages.follow(cx);
      if (["room", "card"].includes(way)) await advance();
      await settle();
      assert.equal(sent().length, 1, way);
      chat.name = "writer";
      chat.items = await readTranscript({ ...readBot("writer"), agent }, 50);
      world.bots.writer = "working";
      await chat.interrupt({ ...readBot("writer"), agent });
      assert.equal(mayHoldStopped("writer"), true, way);
      releaseStopped("writer");
      written[agent].work();
      await chat.interrupt({ ...readBot("writer"), agent });
      assert.equal(mayHoldStopped("writer"), false, `${way}, after the answer began`);
      await query`delete from task_runs`;
      await query`delete from room_deliveries`;
      ahead += 60000;
    }
  });

  test(`${agent}: Stop again holds the box, and the button isn't there while a stop runs`, async () => {
    world.answerHc = ([command]) => (command === "interrupt" ? { stdout: JSON.stringify({ outcome: "still_working" }) } : null);
    await saveAgent("writer", agent);
    await stop(agent);
    sayBoxIsClean("writer");
    let finish;
    world.onHc = ([command]) => (command === "interrupt" ? new Promise((resolve) => (finish = resolve)) : null);
    waysToStop("writer")[0].press();
    while (!finish) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(wayToContinue("writer"), null);
    sayBoxIsClean("writer");
    assert.equal(mayHoldStopped("writer"), true, "a press on a button drawn before");
    world.onHc = null;
    finish();
    while (isStopping("writer")) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(mayHoldStopped("writer"), true);
    assert.equal(wayToContinue("writer").label, "The box is clean");
  });

  test(`${agent}: of two stops together, the one with nothing to give back doesn't release the other`, async () => {
    const answers = [];
    world.onHc = ([command]) => (command === "interrupt" ? new Promise((resolve) => answers.push(resolve)) : null);
    const stops = [stop(agent), stop(agent)];
    while (answers.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
    written[agent].request("Old");
    written[agent].work();
    answers[0]();
    await stops[0];
    assert.equal(mayHoldStopped("writer"), true);
    written[agent].request("New");
    answers[1]();
    world.onHc = null;
    await stops[1];
    assert.equal(mayHoldStopped("writer"), true);
  });

  test(`${agent}: a change of agent that fails after it stopped the bot keeps the box waiting`, async () => {
    await saveAgent("writer", agent);
    world.answerHc = ([command]) => (command === "kill" ? { code: 1, stdout: "", stderr: "no" } : null);
    world.bots.writer = "working";
    await assert.rejects(changeBot({ ...readBot("writer") }, "claude", {}));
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
