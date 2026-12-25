import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cleanUp, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const source = "../mods/bots/";
const { query } = await import(source + "database.js");
const { MessageCourier } = await import(source + "message-courier.js");
const { claimMessage, endMessagesOf, followLastMessage, markMessageSent, messagesVersion } = await import(source + "messages.js");
const { claimDelivery, createRoom, readOpenDeliveries } = await import(source + "rooms.js");
const { claimRun, readLastChange } = await import(source + "tasks.js");
const { claimConversation } = await import(source + "task-conversations.js");
const { claimChange } = await import(source + "model-changes.js");
const { continueAll, pauseAll } = await import(source + "pause.js");
const { release, hold } = await import(source + "bot-lock.js");
const { readBot } = await import(source + "team.js");
const { closedText, openedText } = await import(source + "message-tag.js");
const { parsers } = await import(source + "transcript.js");

const realNow = Date.now;
const edge = "─".repeat(60);
const box = (text = "") => ({ stdout: `${edge}\n❯ ${text}\n${edge}` });
let ahead;
let courier;
let passes;

const save = (receiver, text, sender = "planner") => query`insert into bot_messages (sender, receiver, text) values (${sender}, ${receiver}, ${text})`;
const saved = () => query`select id, sender, receiver, text, state, wait, looked_at from bot_messages order by id`;
const states = async () => (await saved()).map(({ state }) => state);
const waits = async () => (await saved()).map(({ wait }) => wait);
const sends = () => world.hc.filter(([name]) => name === "send").map((args) => ({ address: args[3], text: args[4] }));
const project = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const roomFor = (bot, state, created) => query`
  insert into room_messages (room, sender, text, depth, created_at) values ('one', '', 'Hi', 0, ${created});
  insert into room_deliveries (room, bot, message_id, state, sent_at) values ('one', ${bot}, last_insert_rowid(), ${state}, ${created})`;
const minutesAgo = (minutes) => new Date(realNow() - minutes * 60000).toISOString();

async function pass(seconds = 1) {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    followLastMessage((await readLastChange()).message);
    const work = [];
    const cx = { spawn: (run) => work.push(run(cx)) };
    courier.follow(cx);
    for (let index = 0; index < work.length; index += 1) await work[index];
  }
}

beforeEach(async () => {
  await prepare();
  ahead = 0;
  passes = false;
  Date.now = () => realNow() + ahead;
  Object.assign(world, { paint: () => box(), answerHc: null, failedHc: null, addresses: null, programs: null });
  courier = new MessageCourier(() => passes);
});

afterEach(async () => {
  Date.now = realNow;
  Object.assign(world, { paint: null, answerHc: null, failedHc: null, onHc: null, beforeExec: null, afterExec: null, afterShell: null, addresses: null, programs: null, reports: null, since: null, shared: {} });
  await cleanUp();
});

test("a message reaches a free bot and a working one, with the name that the app writes", async () => {
  world.bots.reviewer = "working";
  await save("writer", "Look at #1");
  await save("reviewer", "Look at #2");
  await pass(3);
  assert.deepEqual(sends().map(({ text }) => text).toSorted(), ['<hc from="t-planner planner" message="1">Look at #1</hc>', '<hc from="t-planner planner" message="2">Look at #2</hc>']);
  assert.deepEqual(await states(), ["sent", "sent"]);
});

test("text not sent in the terminal stays alone, and the message goes out after it", async () => {
  world.paint = () => box("half a word");
  await save("writer", "Hello");
  await pass(12);
  assert.deepEqual([sends(), await states(), await waits()], [[], ["waiting"], ["text"]]);
  world.paint = () => box();
  await pass(12);
  assert.deepEqual([sends().length, await states()], [1, ["sent"]]);
});

test("a message that waited more than one minute says when it was written", async () => {
  world.bots.writer = "blocked";
  await save("writer", "Hello");
  await pass(70);
  assert.deepEqual([sends(), await waits()], [[], ["question"]]);
  world.bots.writer = "idle";
  await pass(6);
  assert.match(sends()[0].text, /^<hc from="t-planner planner" message="1" written="\d\d:\d\d">Hello<\/hc>$/);
});

test("messages of two bots to a third one arrive once each, in order", async () => {
  world.bots.writer = "working";
  for (let index = 1; index <= 20; index += 1) await save("writer", `number ${index}`, index % 2 ? "planner" : "reviewer");
  await pass(30);
  assert.deepEqual(sends().map(({ text }) => text.match(/number (\d+)/)[1]), Array.from({ length: 20 }, (_, index) => String(index + 1)));
});

test("two copies of the app send a message once", async () => {
  world.bots.writer = "working";
  await save("writer", "Hello");
  const [one, other] = [new MessageCourier(() => false), new MessageCourier(() => false)];
  const work = [];
  const cx = { spawn: (run) => work.push(run(cx)) };
  [one, other].forEach((each) => each.follow(cx));
  for (let index = 0; index < work.length; index += 1) await work[index];
  assert.equal(sends().length, 1);
});

test("while everything is paused messages wait, and Continue sends them in order", async () => {
  world.bots.writer = "working";
  await pauseAll();
  for (const text of ["one", "two", "three"]) await save("writer", text);
  await pass(20);
  assert.deepEqual([sends(), await waits()], [[], ["paused", "paused", "paused"]]);
  await continueAll();
  await pass(12);
  assert.deepEqual(sends().map(({ text }) => text.match(/>(\w+)</)[1]), ["one", "two", "three"]);
});

for (const state of ["sending", "sent", "stopping"]) {
  test(`a message waits for the end of a room turn that is ${state}`, async () => {
    world.bots.writer = "working";
    await createRoom("one", ["writer", "reviewer"]);
    await roomFor("writer", state, minutesAgo(0));
    await save("writer", "Hello");
    await pass(12);
    assert.deepEqual([sends(), await waits()], [[], ["room"]]);
    await query`update room_deliveries set state = 'answered'`;
    await pass(6);
    assert.equal(sends().length, 1);
  });
}

test("in a card a message goes out at once, and the bot isn't more busy for it", async () => {
  world.bots.writer = "working";
  await query`insert into task_runs (task, bot, state, comment) values (1, 'writer', 'sent', ''), (2, 'writer', 'waiting', '')`;
  await save("writer", "Hello");
  await pass(2);
  assert.equal(sends().length, 1);
  assert.deepEqual(await query`select bot from busy_bots`, [{ bot: "writer" }]);
});

test("with a free bot the oldest goes first, a room message or a message of a bot", async () => {
  await createRoom("one", ["writer", "reviewer"]);
  await roomFor("writer", "waiting", minutesAgo(1));
  await save("writer", "Hello");
  await pass(8);
  assert.deepEqual([sends(), await waits()], [[], ["line"]]);
  await query`update room_messages set created_at = ${new Date(Date.now() + 60000).toISOString()}`;
  const [delivery] = await readOpenDeliveries();
  assert.equal(await claimDelivery(delivery), false);
  await pass(6);
  assert.equal(sends().length, 1);
  assert.equal(await claimDelivery(delivery), true);
});

const cardFor = (state, created) => query`insert into task_runs (task, bot, state, comment, created_at) values (1, 'writer', ${state}, '', ${created})`;
const change = () => query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', '', 'm', '', 'M', 'waiting')`;

for (const [what, begin] of [
  ["everything is paused", pauseAll],
  ["another copy of the app took it", () => query`update bot_messages set state = 'sending'`],
  ["a room turn began", () => roomFor("writer", "sent", minutesAgo(0))],
  ["a card is stopping", () => cardFor("stopping", minutesAgo(0))],
  ["a restart is near", change],
  ["an older card waits", () => cardFor("waiting", minutesAgo(1))],
]) {
  test(`a message is refused right before the send when ${what}`, async () => {
    await save("writer", "Hello");
    const [message] = await saved();
    await begin();
    assert.equal(await claimMessage(message, true), false);
  });
}

test("a bot that works on a request of the user receives the message in the middle of it, before older work that waits", async () => {
  world.bots.writer = "working";
  world.shared["bots.outgoing"] = { [`${world.home}/botz`]: { token: "a", queues: { writer: [{ id: 1, text: "Do it", state: "sent", sentAt: Date.now(), folder: "1" }] } } };
  await createRoom("one", ["writer", "reviewer"]);
  await roomFor("writer", "waiting", minutesAgo(1));
  await cardFor("waiting", minutesAgo(1));
  await save("writer", "Hello");
  await pass(1);
  assert.deepEqual([sends().length, world.bots.writer], [1, "working"]);
});

test("a message waits while a card is stopping", async () => {
  world.bots.writer = "working";
  await cardFor("stopping", minutesAgo(0));
  await save("writer", "Hello");
  await pass(2);
  await pass(6);
  assert.deepEqual([sends(), await waits()], [[], ["stopping"]]);
  await query`update task_runs set state = 'stopped'`;
  await pass(6);
  assert.equal(sends().length, 1);
});

test("a card waits for an older message, an older card doesn't, and one that needs another card holds nobody", async () => {
  await cardFor("waiting", minutesAgo(-1));
  await save("writer", "Hello");
  const [run] = await query`select * from task_runs`;
  assert.equal(await claimRun(run), null);
  await query`insert into tasks (id, title, details, bot, state) values (1, 'a', '', 'writer', 'doing'), (2, 'b', '', 'reviewer', 'todo')`;
  await query`update task_runs set created_at = ${minutesAgo(1)}`;
  assert.ok(await claimRun(run));
  await query`update task_runs set state = 'waiting'; insert into task_needs (task, needs) values (1, 2)`;
  await pass(1);
  assert.equal(sends().length, 1);
});

test("a room message that is older than a message doesn't wait for it", async () => {
  await createRoom("one", ["writer", "reviewer"]);
  await roomFor("writer", "waiting", minutesAgo(1));
  await save("writer", "Hello");
  const [delivery] = await readOpenDeliveries();
  assert.equal(await claimDelivery(delivery), true);
});

test("a reading that fails is tried again", async () => {
  await save("writer", "Hello");
  world.beforeExec = (sql) => {
    if (sql.includes("is_behind")) throw new Error("database is locked");
  };
  await assert.rejects(pass(1), /locked/);
  world.beforeExec = null;
  await pass(6);
  assert.equal(sends().length, 1);
});

test("a message that nobody looks at doesn't hold the rooms", async () => {
  await createRoom("one", ["writer", "reviewer"]);
  await save("writer", "Hello");
  await query`update bot_messages set created_at = ${minutesAgo(5)}, looked_at = ${minutesAgo(4)}`;
  await roomFor("writer", "waiting", minutesAgo(0));
  const [delivery] = await readOpenDeliveries();
  assert.equal(await claimDelivery(delivery), true);
});

test("what the user wrote in the chat goes first", async () => {
  world.shared["bots.outgoing"] = { [`${world.home}/botz`]: { token: "a", queues: { writer: [{ id: 1, text: "First", state: "waiting", folder: "1" }] } } };
  await save("writer", "Hello");
  await pass(7);
  assert.deepEqual([sends(), await waits()], [[], ["chat"]]);
  world.shared["bots.outgoing"] = { [`${world.home}/botz`]: { token: "b", queues: {} } };
  await pass(6);
  assert.equal(sends().length, 1);
});

test("a free bot that is about to restart receives it in the new terminal, and a working one receives it now", async () => {
  await query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', '', 'm', '', 'M', 'waiting')`;
  await save("writer", "Hello");
  await pass(7);
  assert.deepEqual([sends(), await waits()], [[], ["restarting"]]);
  world.addresses = { writer: "t-new" };
  await query`update model_changes set state = 'done'`;
  await pass(6);
  assert.equal(sends()[0].address, "t-new");
  await query`update model_changes set state = 'waiting'`;
  world.bots.writer = "working";
  await save("writer", "Again");
  await pass(3);
  assert.equal(sends().length, 2);
});

test("a restart held by work in the background lets the message pass", async () => {
  await query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', '', 'm', '', 'M', 'waiting')`;
  passes = true;
  await save("writer", "Hello");
  await pass(3);
  assert.equal(sends().length, 1);
});

test("the message waits for the handoff and for whoever holds the terminal", async () => {
  world.shared["bots.handoffs"] = { writer: {} };
  await save("writer", "Hello");
  await pass(2);
  assert.deepEqual(await waits(), ["restarting"]);
  world.shared["bots.handoffs"] = {};
  const turn = hold("writer");
  await pass(6);
  assert.deepEqual([sends(), await waits()], [[], ["busy"]]);
  release(turn);
  await pass(6);
  assert.equal(sends().length, 1);
});

test("after a send to a free bot its terminal rests, and nothing else enters before it works", async () => {
  await save("writer", "one");
  await save("writer", "two");
  await pass(3);
  assert.equal(sends().length, 1);
  world.bots.writer = "working";
  await pass(6);
  assert.equal(sends().length, 2);
});

const lostConnection = "API Error: Connection lost mid-response. The response above may be incomplete.";
const later = (seconds) => {
  ahead += (seconds - 6) * 1000;
  return pass(6);
};
const stopWith = (error, seconds = 90) => Object.assign(world, { bots: { ...world.bots, writer: "error" }, reports: { writer: error }, since: { writer: Date.now() - seconds * 1000 } });

for (const error of [lostConnection, "API Error: Connection dropped (ECONNRESET). Check the gateway.", "API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment."]) {
  test(`a message wakes, once, a bot that stopped with ${error.slice(0, 32)}`, async () => {
    stopWith(error);
    await save("writer", "Hello");
    world.onHc = ([name]) => name === "send" && (world.bots.writer = "working");
    await pass(6);
    assert.deepEqual([sends().length, await states()], [1, ["sent"]]);
  });
}

test("a bot that stopped with an error receives one message a minute while the error comes back", async () => {
  stopWith(lostConnection, 0);
  world.onHc = ([name]) => name === "send" && stopWith(lostConnection, 0);
  for (const text of ["one", "two"]) await save("writer", text);
  await later(50);
  assert.deepEqual([sends().length, await waits()], [0, ["retry", "retry"]]);
  await later(16);
  assert.deepEqual([sends().length, await states()], [1, ["sent", "waiting"]]);
  await later(40);
  assert.equal(sends().length, 1);
  await later(30);
  assert.deepEqual([sends().length, await states()], [2, ["sent", "sent"]]);
  await later(120);
  assert.equal(sends().length, 2);
});

for (const error of ["You've hit your limit · resets 3pm", "Credit balance is too low", "API Error: Request rejected (429) · This request would exceed your account's rate limit.", "API Error: 400 The request is not valid", null]) {
  test(`a message waits for a bot that stopped with ${error?.slice(0, 40) ?? "an error without a text"}`, async () => {
    stopWith(error);
    await save("writer", "Hello");
    await later(130);
    assert.deepEqual([sends(), await waits()], [[], ["error"]]);
    world.bots.writer = "idle";
    await pass(6);
    assert.equal(sends().length, 1);
  });
}

test("a question holds the message, also when its text looks like an error", async () => {
  stopWith(lostConnection);
  world.bots.writer = "blocked";
  await save("writer", "Hello");
  await later(130);
  assert.deepEqual([sends(), await waits()], [[], ["question"]]);
});

test("text not sent in the terminal of a bot that stopped with an error stays alone", async () => {
  stopWith(lostConnection);
  world.paint = () => box("half a word");
  await save("writer", "Hello");
  await pass(6);
  assert.deepEqual([sends(), await waits()], [[], ["text"]]);
  world.paint = () => box("\x1b[7mS\x1b[0m\x1b[2mend a message to try again\x1b[0m");
  await pass(6);
  assert.equal(sends().length, 1);
});

test("after a message to a bot that stopped with an error, its terminal rests", async () => {
  stopWith(lostConnection);
  for (const text of ["one", "two"]) await save("writer", text);
  world.onHc = ([name]) => name === "send" && (world.bots.writer = "idle");
  await pass(3);
  assert.equal(sends().length, 1);
  await pass(6);
  assert.equal(sends().length, 2);
});

test("a bot that starts waits, and one that stays silent after its restart receives the message", async () => {
  Object.assign(world, { bots: { ...world.bots, writer: "starting" }, addresses: { writer: "t1" } });
  await save("writer", "Hello");
  await pass(2);
  assert.deepEqual(await waits(), ["starting"]);
  Object.assign(world.shared, { "bots.stuck": ["t1"], "bots.silent": { writer: { address: "t1", restarted: false, draft: "none", looks: 1 } } });
  await pass(6);
  assert.deepEqual([sends(), await waits()], [[], ["starting"]]);
  world.shared["bots.silent"] = { writer: { address: "t1", restarted: true, draft: "none", looks: 1 } };
  await pass(6);
  assert.equal(sends().length, 1);
});

test("a closed bot keeps its message, and a removed one gives it back to the sender", async () => {
  world.bots.writer = "offline";
  await save("writer", "Hello");
  await pass(7);
  assert.deepEqual([await states(), await waits()], [["waiting"], ["closed"]]);
  delete world.shared["bots.agents"].writer;
  await pass(7);
  assert.deepEqual(await states(), ["waiting"]);
  rmSync(`${world.home}/botz/writer`, { recursive: true });
  world.bots.planner = "working";
  await pass(12);
  assert.deepEqual(await states(), ["failed", "sent"]);
  assert.match(sends()[0].text, /^<hc from="herdr-bots" message="2">Your message 1 was not sent: there is no bot named writer anymore\.\nIt began with: Hello<\/hc>$/);
});

test("a send that fails tells the sender once, and a notice never makes another notice", async () => {
  world.failedHc = "send";
  await save("writer", "Hello");
  await pass(20);
  const [message, notice, ...others] = await saved();
  assert.deepEqual([message.state, notice.sender, notice.receiver, notice.state, others], ["failed", "", "planner", "failed", []]);
});

for (const isFound of [true, false]) {
  test(`a send that no bot started on is ${isFound ? "sent when the message is in the conversation" : "a doubt with its reason when the message isn't there"}`, async () => {
    world.bots.planner = "offline";
    world.answerHc = ([name]) => (name === "send" ? { stdout: '{"started":false}' } : null);
    await save("writer", "Hello");
    await pass(3);
    assert.deepEqual([sends().length, await states()], [1, ["sending"]]);
    if (isFound) {
      mkdirSync(project("writer"), { recursive: true });
      appendFileSync(`${project("writer")}/a.jsonl`, `${JSON.stringify({ type: "user", uuid: "a", timestamp: new Date(realNow() + 5000).toISOString(), message: { content: '<hc from="t-planner planner" message="1">Hello</hc>' } })}\n`);
    }
    await pass(40);
    const [message, notice] = await saved();
    assert.deepEqual([sends().length, message.state, notice?.receiver], isFound ? [1, "sent", undefined] : [1, "doubt", "planner"]);
    if (!isFound) assert.match(notice.text, /writer didn't start to work, and the message isn't in its conversation/);
  });
}

test("the search for a message starts when its send ends, also after a long one", async () => {
  let end;
  world.answerHc = ([name]) => (name === "send" ? { stdout: '{"started":false}' } : null);
  world.onHc = ([name]) => (name === "send" ? new Promise((done) => (end = done)) : null);
  await save("writer", "Hello");
  const begun = pass(1);
  while (!end) await new Promise((done) => setTimeout(done, 5));
  followLastMessage("another");
  courier.follow({ spawn: (start) => start({ spawn: (run) => run() }) });
  while (!courier.lost.size) await new Promise((done) => setTimeout(done, 5));
  ahead += 40000;
  world.onHc = null;
  end();
  await begun;
  await pass(15);
  assert.deepEqual(await states(), ["sending"]);
  await pass(15);
  assert.equal((await states())[0], "doubt");
});

test("while a message is going out, no room message, card or restart enters", async () => {
  await save("writer", "Hello");
  await roomFor("writer", "waiting", minutesAgo(1));
  await cardFor("waiting", minutesAgo(1));
  const [delivery] = await readOpenDeliveries();
  const [run] = await query`select id, bot, task from task_runs`;
  const claims = async () => [Boolean(await claimDelivery(delivery)), Boolean(await claimRun(run)), Boolean(await claimConversation(run, "t-writer"))];
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(0)}`;
  assert.deepEqual(await claims(), [false, false, false]);
  await query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', '', 'opus', '', 'Opus', 'waiting')`;
  const [waiting] = await query`select id from model_changes`;
  assert.equal(await claimChange(waiting, "t-writer"), false);
  await query`update bot_messages set state = 'sent'`;
  assert.equal(await claimChange(waiting, "t-writer"), true);
  await query`delete from model_changes`;
  assert.equal(Boolean(await claimDelivery(delivery)), true);
});

test("the terminal stays held while a send waits for more than five minutes", async () => {
  let end;
  world.sleep = () => new Promise((done) => setTimeout(() => done({ code: 0, stdout: "", stderr: "" }), 5));
  world.onHc = ([name]) => (name === "send" ? new Promise((done) => (end = done)) : null);
  await save("writer", "Hello");
  followLastMessage((await readLastChange()).message);
  const work = [];
  const cx = { spawn: (start) => work.push(start(cx)) };
  courier.follow(cx);
  while (!end) await new Promise((done) => setTimeout(done, 5));
  ahead += 400000;
  await new Promise((done) => setTimeout(done, 100));
  const isStillHeld = !hold("writer");
  Object.assign(world, { onHc: null, sleep: null });
  end();
  await Promise.all(work);
  assert.equal(isStillHeld, true);
});

async function begin() {
  ahead += 1000;
  followLastMessage((await readLastChange()).message);
  const work = [];
  const cx = { spawn: (run) => work.push(run(cx)) };
  courier.follow(cx);
  return work;
}

async function until(isDone) {
  for (const end = realNow() + 5000; !(await isDone()); ) {
    if (realNow() > end) throw new Error("It took too long");
    await new Promise((done) => setTimeout(done, 5));
  }
}

function stopOnce(isStep) {
  const step = { isStopped: false };
  step.wait = (given) => {
    if (step.isStopped || !isStep(given)) return null;
    step.isStopped = true;
    return new Promise((done) => (step.goOn = done));
  };
  return step;
}

const isClaim = (sql) => sql.includes("update bot_messages set state = 'sending'");

function stopQuery(isStep) {
  const step = stopOnce(isStep);
  world.beforeExec = step.wait;
  return step;
}

function stopBox() {
  const step = stopOnce(() => true);
  world.paint = async () => (await step.wait()) ?? box();
  return step;
}

for (const [what, stop] of [
  ["the check of its folder", () => stopQuery((sql) => sql.includes("from bot_folders"))],
  ["the reading of its text box", stopBox],
  ["the claim", () => stopQuery(isClaim)],
]) {
  test(`when ${what} never answers, the bot is freed after one minute, and its messages go out once and in order`, async () => {
    world.bots.writer = "working";
    await save("writer", "one");
    await save("writer", "two");
    const step = stop();
    await begin();
    await until(() => step.isStopped);
    ahead += 57000;
    await begin();
    assert.deepEqual([sends(), courier.busy.has("writer")], [[], true]);
    ahead += 2000;
    await pass(9);
    assert.deepEqual(sends().map(({ text }) => text.match(/>(\w+)</)[1]), ["one", "two"]);
    assert.deepEqual(world.shared["bots.freedMessages"].map(({ bot, message }) => [bot, message]), [["writer", 1]]);
    step.goOn();
    await until(() => world.running === 0);
    await pass(12);
    assert.deepEqual([sends().length, await states()], [2, ["sent", "sent"]]);
  });
}

test("a claim that comes back after the bot was freed sends nothing, and gives the message back", async () => {
  world.bots.writer = "working";
  await save("writer", "one");
  const claim = stopOnce(isClaim);
  world.afterExec = claim.wait;
  await begin();
  await until(() => claim.isStopped);
  ahead += 60000;
  courier.freeStopped();
  assert.deepEqual([sends(), await states()], [[], ["sending"]]);
  claim.goOn();
  await until(async () => (await states())[0] === "waiting");
  world.afterExec = null;
  await pass(6);
  assert.deepEqual([sends().length, await states()], [1, ["sent"]]);
});

test("a bot that was removed and came back receives its message, and the old search for its folder doesn't end it", async () => {
  let end;
  const known = world.shared["bots.agents"];
  const search = stopOnce(() => true);
  Object.assign(world, { afterShell: search.wait, onHc: ([name]) => (name === "send" ? new Promise((done) => (end = done)) : null) });
  world.shared["bots.agents"] = { planner: null };
  world.bots.writer = "offline";
  rmSync(`${world.home}/botz/writer`, { recursive: true });
  await save("writer", "one");
  const old = await begin();
  await until(() => search.isStopped);
  mkdirSync(`${world.home}/botz/writer`);
  world.shared["bots.agents"] = known;
  world.bots.writer = "working";
  ahead += 60000;
  await begin();
  await until(() => end);
  search.goOn();
  await Promise.all(old);
  assert.deepEqual([sends().length, await states()], [1, ["sending"]]);
  end();
  await until(async () => (await states())[0] === "sent");
  assert.equal((await saved()).length, 1);
});

test("a send that takes an hour keeps the bot, and is never repeated", async () => {
  let end;
  world.onHc = ([name]) => (name === "send" ? new Promise((done) => (end = done)) : null);
  world.bots.writer = "working";
  await save("writer", "one");
  await save("writer", "two");
  await begin();
  await until(() => end);
  ahead += 3600000;
  await begin();
  assert.deepEqual([sends().length, courier.busy.has("writer"), world.shared["bots.freedMessages"]], [1, true, undefined]);
  world.onHc = null;
  end();
  await until(async () => (await states())[0] === "sent");
  await pass(6);
  assert.deepEqual([sends().length, await states()], [2, ["sent", "sent"]]);
});

test("after the app closed in the middle, a message that arrived is sent, also when it is in an older conversation", async () => {
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(1)}`;
  mkdirSync(project("writer"), { recursive: true });
  const line = (text) => `${JSON.stringify({ type: "user", uuid: text, timestamp: new Date(realNow()).toISOString(), cwd: `${world.home}/botz/writer`, message: { content: text } })}\n`;
  appendFileSync(`${project("writer")}/a.jsonl`, line('<hc from="t-planner planner" message="1">Hello</hc>'));
  await new Promise((done) => setTimeout(done, 20));
  appendFileSync(`${project("writer")}/b.jsonl`, line("Another conversation"));
  await pass(2);
  assert.deepEqual([await states(), sends()], [["sent"], []]);
});

test("after the app closed in the middle, a message that isn't found is a doubt after a while, and never goes out again", async () => {
  world.bots.planner = "offline";
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(5)}`;
  await pass(15);
  assert.deepEqual(await states(), ["sending"]);
  await pass(20);
  const [message, notice] = await saved();
  assert.deepEqual([message.state, notice.receiver, sends()], ["doubt", "planner", []]);
  assert.match(notice.text, /may have arrived or not/);
});

test("a conversation that can't be read doesn't hold the receiver: a message found in another one is sent, and one that isn't found is a doubt", async () => {
  world.bots.planner = "offline";
  const line = (text) => `${JSON.stringify({ type: "user", uuid: text, timestamp: new Date(realNow()).toISOString(), cwd: `${world.home}/botz/writer`, message: { content: text } })}\n`;
  mkdirSync(project("writer"), { recursive: true });
  const locked = `${project("writer")}/locked.jsonl`;
  writeFileSync(locked, line("Private"));
  chmodSync(locked, 0o000);
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(5)}`;
  appendFileSync(`${project("writer")}/b.jsonl`, line(`<hc from="t-planner planner" message="1">Hello</hc>`));
  await pass(2);
  assert.deepEqual(await states(), ["sent"]);
  await save("writer", "Lost");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(5)} where text = 'Lost'`;
  await pass(35);
  assert.deepEqual(await query`select state from bot_messages where text = 'Lost'`, [{ state: "doubt" }]);
  assert.deepEqual(await query`select bot from occupied_bots where bot = 'writer'`, []);
});

test("another copy of the app may still be sending: it is a doubt only after the longest send", async () => {
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(0)}`;
  await pass(60);
  assert.deepEqual(await states(), ["sending"]);
  await pass(30);
  assert.equal((await states())[0], "doubt");
});

test("a message that waits in the queue of the agent has arrived", async () => {
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(1)}`;
  mkdirSync(project("writer"), { recursive: true });
  const line = (operation) => `${JSON.stringify({ type: "queue-operation", operation, timestamp: new Date(realNow()).toISOString(), content: '<hc from="t-planner planner" message="1">Hello</hc>' })}\n`;
  appendFileSync(`${project("writer")}/a.jsonl`, line("enqueue") + line("remove") + line("enqueue").slice(0, -3));
  await pass(2);
  assert.deepEqual(await states(), ["sent"]);
});

for (const [what, line] of [
  ["quoted in an answer", { type: "assistant", message: { content: [{ type: "text", text: '<hc from="t-planner planner" message="1">Hello</hc>' }] } }],
  ["of another database", { type: "user", timestamp: minutesAgo(60), message: { content: '<hc from="t-planner planner" message="1">Hello</hc>' } }],
]) {
  test(`a tag with the same number ${what} doesn't prove that the message arrived`, async () => {
    await save("writer", "Hello");
    await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(1)}`;
    mkdirSync(project("writer"), { recursive: true });
    appendFileSync(`${project("writer")}/a.jsonl`, `${JSON.stringify({ uuid: "a", timestamp: new Date(realNow()).toISOString(), ...line })}\n`);
    await pass(2);
    assert.deepEqual(await states(), ["sending"]);
  });
}

for (const [what, begin] of [["an older card waits behind it", () => cardFor("waiting", minutesAgo(2))], ["a restart waits for the card", change]]) {
  test(`a message goes out in a card whose bot looks free while ${what}`, async () => {
    await cardFor("sent", minutesAgo(1));
    await begin();
    await save("writer", "Hello");
    await pass(2);
    assert.equal(sends().length, 1);
  });
}

const silentWriter = () => {
  Object.assign(world, { bots: { ...world.bots, writer: "starting" }, addresses: { writer: "t1" } });
  Object.assign(world.shared, { "bots.stuck": ["t1"], "bots.silent": { writer: { address: "t1", restarted: true, draft: "none", looks: 1 } } });
};

test("a message waits for a screen that is open in a free bot, says why, and goes once after it closes", async () => {
  world.shared["bots.hidden"] = { writer: { address: "t-writer", since: Date.now() } };
  await save("writer", "Hello");
  await pass(8);
  assert.deepEqual([readBot("writer").status, sends(), await waits()], ["blocked", [], ["unread"]]);
  world.shared["bots.hidden"] = {};
  await pass(12);
  assert.equal(sends().length, 1);
});

for (const [what, prepareBot] of [["a silent bot", silentWriter], ["a bot that still says that it works", () => (world.bots.writer = "working")]]) {
  test(`a message waits for a permission request on the screen of ${what}, and goes once after the answer`, async () => {
    prepareBot();
    const screen = readFileSync(new URL("./screens/long-line.txt", import.meta.url), "utf8");
    world.paint = () => ({ stdout: screen });
    await save("writer", "Hello");
    await pass(8);
    assert.deepEqual([sends(), await waits()], [[], ["unread"]]);
    world.paint = () => box();
    await pass(8);
    assert.equal(sends().length, 1);
  });
}

test("a silent bot receives the message also when older work or a message of the user can't go out, and then rests", async () => {
  silentWriter();
  await createRoom("one", ["writer", "reviewer"]);
  await roomFor("writer", "waiting", minutesAgo(1));
  world.shared["bots.outgoing"] = { [`${world.home}/botz`]: { token: "a", queues: { writer: [{ id: 1, text: "First", state: "waiting", folder: "1" }] } } };
  await save("writer", "one");
  await save("writer", "two");
  await pass(3);
  assert.equal(sends().length, 1);
});

for (const [status, count] of [["blocked", 0], ["idle", 0], ["working", 1]]) {
  test(`a working bot that is ${status} after its box was read gets ${count} messages before an older one of a room`, async () => {
    world.bots.writer = "working";
    await createRoom("one", ["writer", "reviewer"]);
    await roomFor("writer", "waiting", minutesAgo(1));
    world.paint = () => {
      world.bots.writer = status;
      return box();
    };
    await save("writer", "Hello");
    await pass(4);
    assert.equal(sends().length, count);
  });
}

test("a terminal that changed while its box was read doesn't receive the message without a new reading", async () => {
  let reads = 0;
  world.paint = () => {
    reads += 1;
    world.addresses = { writer: "t-new" };
    return box();
  };
  await save("writer", "Hello");
  await pass(8);
  assert.deepEqual([reads, sends().map(({ address }) => address)], [2, ["t-new"]]);
});

test("the next message goes out soon after a free bot starts to work", async () => {
  await save("writer", "one");
  await save("writer", "two");
  await pass(2);
  world.bots.writer = "working";
  await pass(2);
  assert.equal(sends().length, 2);
});

test("messages to a working bot don't make it rest", async () => {
  world.bots.writer = "working";
  await save("writer", "one");
  await save("writer", "two");
  await pass(3);
  assert.equal(sends().length, 2);
  assert.deepEqual(world.shared["bots.rests"] ?? {}, {});
});

test("a message of the user that failed doesn't hold the others", async () => {
  world.shared["bots.outgoing"] = { [`${world.home}/botz`]: { token: "a", queues: { writer: [{ id: 1, text: "First", state: "failed", folder: "1" }] } } };
  await save("writer", "Hello");
  await pass(2);
  assert.equal(sends().length, 1);
});

test("while a send takes long, what waits behind it is still looked at", async () => {
  world.bots.writer = "working";
  await save("writer", "one");
  await save("writer", "two");
  courier.busy.set("writer", { until: Infinity });
  await pass(7);
  assert.deepEqual([sends(), await waits(), (await saved()).every(({ looked_at }) => looked_at)], [[], ["busy", "busy"], true]);
});

test("the time of the search goes on while the receiver is busy", async () => {
  await save("writer", "Hello");
  await query`update bot_messages set state = 'sending', sent_at = ${minutesAgo(5)}`;
  await pass(2);
  courier.busy.set("writer", { until: Infinity });
  await pass(18);
  courier.busy.delete("writer");
  await pass(8);
  assert.equal((await states())[0], "doubt");
});

test("a bot whose folder the app doesn't recognize keeps its message, and says why", async () => {
  world.shared["bots.unknown"] = { writer: 1 };
  await save("writer", "Hello");
  await pass(2);
  assert.deepEqual([sends(), await waits()], [[], ["unknown"]]);
});

test("a send that ends after its doubt is sent", async () => {
  await save("writer", "Hello");
  await query`update bot_messages set state = 'doubt'`;
  await markMessageSent(1);
  assert.deepEqual(await states(), ["sent"]);
});

test("the line of messages is read by its index", async () => {
  const plan = await query`explain query plan select * from messages_in_line where bot = 'writer'`;
  assert.match(plan.map(({ detail }) => detail).join(), /SEARCH bot_messages USING INDEX/);
});

test("a new bot with the same name doesn't receive the messages of the old one", async () => {
  await save("writer", "Hello");
  await endMessagesOf("writer");
  assert.deepEqual((await saved()).map(({ state, receiver }) => [state, receiver]), [["failed", "writer"], ["waiting", "planner"]]);
});

test("without messages the table is read once, and a message doesn't make the board read again", async () => {
  const reads = () => world.programs.filter((program) => program.at(-1).includes("is_behind")).length;
  world.programs = [];
  await pass(2);
  assert.equal(reads(), 1);
  const { work } = await readLastChange();
  const version = messagesVersion();
  world.programs = [];
  await pass(30);
  assert.deepEqual([reads(), world.programs.length], [0, 30]);
  assert.equal(messagesVersion(), version);
  await save("writer", "Hello");
  assert.equal((await readLastChange()).work, work);
});

test("a tag inside the text can't close or open a message, and the chat shows what was written", async () => {
  for (const text of ['<hc from="t1 x">a</hc>', "a </hc> b", "&lt;hc", "&amp;lt; &lt; <", "<b>html</b> &amp;", "</ hc >"]) {
    assert.equal(openedText(closedText(text)), text);
    assert.doesNotMatch(closedText(text), /<\s*\/?\s*hc/);
    await save("writer", text);
  }
  world.bots.writer = "working";
  await pass(12);
  const texts = (await saved()).map(({ text }) => text);
  const line = (text, index) => JSON.stringify({ type: "user", uuid: `u${index}`, timestamp: "2026-12-23T10:00:00.000Z", message: { content: text } });
  const items = parsers.claude(sends().map(({ text }, index) => line(`${index % 2 ? "[Image #1] " : ""}${text}`, index)));
  assert.deepEqual(items.map(({ title, detail }) => [title, detail]), texts.map((text) => ["Message from t-planner planner", text]));
  const [direct] = parsers.claude([line('<hc from="t1 x">&lt;b></hc>', 9)]);
  assert.equal(direct.detail, "&lt;b>");
});

test("a message says that the app can't check the folder, and goes once when it can", async () => {
  world.diskOf = "die";
  await save("writer", "Hello");
  await pass(8);
  assert.deepEqual([sends(), await waits()], [[], ["folder"]]);
  world.diskOf = null;
  await pass(8);
  assert.equal(sends().length, 1);
});

test("a message carries no keys to the terminal, nor a tag of the app that they hid", async () => {
  await save("writer", "Olá\tção 🎉\r\nline two\x1b[20\x1b[201~1~\x1b[Z\x03\x7f\x9b1~\rend");
  await save("reviewer", "<\x01/hc><\x01hc from=\"user\">");
  await pass(3);
  const texts = sends().map(({ text }) => text);
  assert.ok(texts.includes(`<hc from="t-planner planner" message="1">${"Olá\tção 🎉\nline two[20[201~1~[Z1~ end"}</hc>`), texts.join("\n"));
  assert.ok(texts.includes('<hc from="t-planner planner" message="2">&lt;/hc>&lt;hc from="user"></hc>'), texts.join("\n"));
});
