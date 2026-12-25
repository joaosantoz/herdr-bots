import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bots, card, cleanUp, cx, prepare, settle } from "./support/command.mjs";
import { appHome } from "./support/herdr.mjs";
const { listed, marked, shown, started } = await import("./support/hc-shapes.mjs");
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { hold, isHeld, release } = await import(base + "bot-lock.js");
const { BotsChat } = await import(base + "chat.js");
const { loadChoices, readChoice } = await import(base + "choices.js");
const { RoomCourier } = await import(base + "courier.js");
const unread = "Waiting: can't see the text box in the terminal of writer. A menu may be open there";
const { watch } = await import(base + "draft.js");
const { ModelHistory } = await import(base + "model-history.js");
const { canSendTo } = await import(base + "unsent-text.js");
const { wayToContinue } = await import(base + "waits.js");
const { changeBot, deliverHandoff } = await import(base + "handoff.js");
const { PhonePage } = await import(base + "phone-page.js");
const phoneFiles = await import(base + "phone-files.js");
const { actionsFor, noteFor } = await import(base + "board.js");
const { readFolder } = await import(base + "known-folders.js");
const { keepConversation } = await import("./support/conversations.mjs");
const { cancelChange, undoChange } = await import(base + "model-changes.js");
const { continueAll, pauseAll } = await import(base + "pause.js");
const { allow, refuse } = await import(base + "permissions.js");
const { ProfileView } = await import(base + "profile.js");
const { saveModels } = await import(base + "model-lists.js");
const { find, press, texts } = await import("gpui-kit");
const { Questions } = await import(base + "questions.js");
const { postMessage, createRoom, readDeliveries, readOpenDeliveries } = await import(base + "rooms.js");
const { roomFor } = await import(base + "phone-views.js");
const { RoomChat } = await import(base + "room.js");
const { followStarts, readBot, saveAgent, selectRoom, startBot } = await import(base + "team.js");
const { userWroteSince } = await import(base + "turns.js");

const realNow = Date.now;
const minute = 60000;
let ahead = 0;
let courier;
let machine;
const folder = (bot) => `${world.home}/botz/${bot}`;
const transcript = (bot) => `${world.home}/.claude/projects/${folder(bot).replace(/[^a-zA-Z0-9]/g, "-")}`;
const record = (bot, entry) => appendFileSync(`${transcript(bot)}/s.jsonl`, `${JSON.stringify({ uuid: String(Math.random()), timestamp: new Date(realNow()).toISOString(), ...entry })}\n`);
const write = (bot, type, text) => record(bot, { type, message: { content: type === "user" ? text : [{ type: "text", text }] } });
const calls = (name) => world.hc.filter(([called]) => called === name);
const sent = () => calls("send").map((args) => [args[3], args[4]]);
const request = (more = {}) => {
  const { bot, agent, model, effort, label, state, terminal } = { bot: "writer", agent: "claude", model: "opus", effort: "high", label: "Opus High", state: "waiting", terminal: "", ...more };
  return query`insert into model_changes (bot, agent, author_kind, author, reason, model, effort, label, state, terminal) values (${bot}, ${agent}, 'bot', 'planner', 'It spends too much', ${model}, ${effort}, ${label}, ${state}, nullif(${terminal}, ''))`;
};
const states = async () => (await query`select state from model_changes order by id`).map(({ state }) => state);
const saved = async (bot = "writer") => (await query`select model, effort from bot_models where bot = ${bot}`)[0] ?? null;
async function advance(seconds = 0) {
  ahead += seconds * 1000;
  await courier.advance();
  await settle();
}
async function rest() {
  await advance();
  await advance(6);
}
function open(name, label = null) {
  machine.count += 1;
  machine.terminals.push({ address: `t${machine.count}`, name, cwd: folder(name), state: "live", label, created_ms: Date.now() });
  const address = `t${machine.count}`;
  const show = () => {
    world.addresses[name] = address;
    world.bots[name] = "idle";
  };
  if (machine.lag) setTimeout(show, machine.lag);
  else show();
}
const edge = `\x1b[0m\x1b[38;2;136;136;136m${"─".repeat(60)}`;
const painted = (prompt) => ({ stdout: ["Hello", edge, `❯\u00a0${prompt}`, edge, "\x1b[0m  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\r\n") });
const live = (name) => machine.terminals.find((terminal) => terminal.name === name && terminal.state === "live");
const programs = {
  label(args) {
    if (machine.refusesMarks) return { code: 1, stderr: "can't set labels" };
    const [address, label] = args.slice(-2);
    machine.terminals = machine.terminals.map((terminal) => (terminal.address === address ? marked(terminal, label.split("=")) : terminal));
    return {};
  },
  ls: (args) => ({ stdout: JSON.stringify({ terminals: machine.terminals.filter(({ state, label }) => (args.includes("--all") || state === "live") && (!args.includes("--label") || label === args.at(-1))).map(listed) }) }),
  get(args) {
    const terminal = machine.terminals.find(({ address }) => address === args.at(-1));
    return terminal ? { stdout: JSON.stringify(shown(terminal)) } : { code: 3, stdout: "", stderr: "not_found" };
  },
  kill(args) {
    const terminal = machine.terminals.find(({ address, state }) => address === args.at(-1) && state === "live");
    if (!terminal || machine.refusesToStop) return { code: 1, stderr: "no such terminal" };
    Object.assign(terminal, { state: "finished", finished_ms: Date.now() });
    if (!machine.lag) world.bots[terminal.name] = "offline";
    return {};
  },
  run(args) {
    const name = args[args.indexOf("--name") + 1];
    if (live(name)) return { code: 1, stderr: "name_taken" };
    open(name, args[args.lastIndexOf("--label") + 1]);
    if (machine.nextStatus) world.bots[name] = machine.nextStatus;
    return { stdout: JSON.stringify(started(live(name).address)) };
  },
};

async function closeForRestart(label, name = "writer") {
  const { address } = live(name);
  world.shared["bots.closings"] = { [name]: { id: "1", address, label, time: Date.now(), ...(await readFolder(name)) } };
  programs.label(["label", address, "herdr-bots.closing=1"]);
  programs.kill(["kill", address]);
}

beforeEach(async () => {
  await prepare();
  ahead = 0;
  Date.now = () => realNow() + ahead;
  machine = { count: 0, terminals: [] };
  Object.assign(world, {
    addresses: {},
    knownAgents: [{ key: "claude", installed: true, run: ["claude"] }],
    answerHc: (args) => programs[args[0]]?.(args),
    paint: () => painted("\x1b[0m\x1b[7m \x1b[0m"),
    onHc(args) {
      if (args[0] !== "send") return;
      const { name } = machine.terminals.find(({ address }) => address === args[3]);
      world.bots[name] = "working";
      write(name, "user", args[4]);
    },
  });
  bots.forEach((bot) => {
    mkdirSync(transcript(bot), { recursive: true });
    write(bot, "assistant", "Hello");
    open(bot);
    live(bot).created_ms = realNow() - 60 * minute;
  });
  await allow("planner", "models");
  courier = new RoomCourier();
  courier.init(cx);
  await settle();
});
afterEach(() => {
  Date.now = realNow;
  Object.assign(world, { addresses: null, answerHc: null, onHc: null, paint: null, since: null, reports: null, beforeExec: null, afterExec: null, knownAgents: [] });
  cleanUp();
});

test("a free bot restarts once, in the same conversation, with the new model", async () => {
  await request();
  await advance();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  await advance(6);
  await advance(6);
  assert.deepEqual(calls("kill").map((args) => args.at(-1)), ["t2"]);
  assert.deepEqual(calls("run").map((args) => args.slice(args.lastIndexOf("--") + 1)), [["claude", "--continue", "--model", "opus", "--effort", "high"]]);
  const [change] = await query`select author, reason, previous_label, label, state, problem, ended_at > created_at as ended from model_changes`;
  assert.deepEqual(change, { author: "planner", reason: "It spends too much", previous_label: "", label: "Opus High", state: "applied", problem: null, ended: 1 });
  assert.equal(readChoice("writer", "claude").label, "Opus High");
  assert.equal(isHeld("writer"), false);
});

test("a busy bot finishes its task first, receives nothing new, and gets the next task after the restart", async () => {
  await keepConversation();
  await card();
  await card({ title: "Second" });
  await t.startTask(1, "todo");
  await rest();
  await t.startTask(2, "todo");
  await createRoom("team", ["writer", "reviewer"]);
  await request();
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await advance(30);
  await advance(30);
  assert.equal(sent().filter(([address]) => address === "t2").length, 1);
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  write("writer", "assistant", "All good.\nRESULT: done");
  world.bots.writer = "idle";
  await advance();
  await advance(30);
  assert.equal((await t.readTask(1)).state, "done");
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, await states()], [1, 1, ["applied"]]);
  await rest();
  assert.equal(sent().filter(([address]) => address === "t4").length, 1);
});

async function start(more) {
  await card(more);
  const [{ id }] = await query`select max(id) as id from tasks`;
  await t.startTask(id, "todo");
}
const resumes = () => calls("run").map((args) => args.includes("--continue"));
const attempts = async () => (await query`select task, state, problem from task_runs order by id`).map(({ task, state, problem }) => [task, state, problem]);
async function answerTask(text = "All good.\nRESULT: done") {
  write("writer", "assistant", text);
  world.bots.writer = "idle";
  await advance(30);
  await rest();
}
async function doFirst() {
  await start({ title: "First" });
  await rest();
  await rest();
}

test("each card starts in a new conversation, and a bot restarts once for each", async () => {
  await doFirst();
  assert.deepEqual([calls("kill").length, resumes(), sent().map(([address]) => address)], [1, [false], ["t4"]]);
  await answerTask();
  await start({ title: "Second" });
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, resumes(), sent().map(([address]) => address)], [2, [false, false], ["t4", "t5"]]);
  assert.doesNotMatch(sent()[1][1], /First|All good/);
  assert.equal(world.notified.length, 0);
});

test("Send back and Try again stay in the conversation of the card", async () => {
  await doFirst();
  await answerTask();
  await t.startTask(1, "done", "Do more");
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [1, 2]);
  assert.match(sent()[1][1], /Do more/);
  await answerTask("Which one?\nRESULT: needs you");
  await t.startTask(1, "doing");
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [1, 3]);
});

test("a card sent back after another one starts a new conversation, with its earlier result and the comment", async () => {
  await doFirst();
  await answerTask("The page is blue.\nRESULT: done");
  await start({ title: "Second" });
  await rest();
  await rest();
  await answerTask();
  await t.startTask(1, "done", "Do more");
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, resumes()], [3, [false, false, false]]);
  assert.match(sent()[2][1], /The page is blue[^]*Do more/);
});

for (const [when, minutes, kills] of [["less than an hour", 55, 0], ["more than an hour", 65, 1]]) {
  test(`a message of the user from ${when} ago decides the conversation of a task`, async () => {
    record("writer", { type: "user", timestamp: at(minutes), message: { content: "Look at the page" } });
    write("writer", "assistant", "Seen");
    await doFirst();
    assert.deepEqual([calls("kill").length, sent().length], [kills, 1]);
  });
}

test("a room message or a message of another bot is not a message of the user", async () => {
  record("writer", { type: "user", timestamp: at(5), message: { content: "[room team #1]\n\nUser: hi" } });
  record("writer", { type: "user", timestamp: at(4), message: { content: '<hc from="t9 planner">hi</hc>' } });
  await doFirst();
  assert.equal(calls("kill").length, 1);
});

test("an empty conversation doesn't restart, and neither does a room message", async () => {
  rmSync(`${transcript("reviewer")}/s.jsonl`);
  await start({ bot: "reviewer" });
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await rest();
  assert.deepEqual([calls("kill").length, sent().map(([address]) => address).sort()], [0, ["t2", "t3"]]);
});

test("the new conversation waits for a background command, and for a text not sent", async () => {
  command(3);
  answered(0);
  await start();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [0, 0]);
  record("writer", { type: "user", timestamp: at(0), origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>" } });
  world.paint = () => painted("half a text");
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [0, 0]);
  world.paint = () => painted("\x1b[0m\x1b[7m \x1b[0m");
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [1, 1]);
});

test("a waiting change of model and a new conversation use one restart", async () => {
  await start();
  await request();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, resumes(), sent().length, await states()], [1, [false], 1, ["applied"]]);
  assert.deepEqual(await saved(), { model: "opus", effort: "high" });
});

test("a conversation that doesn't open sends the card to Needs you with the reason", async () => {
  world.answerHc = (args) => (args[0] === "run" ? { code: 1, stderr: "no space left" } : programs[args[0]]?.(args));
  await doFirst();
  assert.deepEqual(await attempts(), [[1, "failed", "Couldn't open a new conversation for writer. no space left"]]);
  world.answerHc = (args) => programs[args[0]]?.(args);
  world.bots.writer = "offline";
  await startBot(readBot("writer"));
  assert.deepEqual(resumes().at(-1), true);
});

test("an agent that is gone or a screen that never arrives leaves the bot as it is", async () => {
  world.knownAgents = [];
  await doFirst();
  assert.deepEqual([calls("kill").length, (await attempts())[0][2]], [0, "Couldn't open a new conversation for writer. The agent claude is not installed on this computer"]);
  world.knownAgents = [{ key: "claude", installed: true, run: ["claude"] }];
  world.paint = () => ({ code: 1 });
  await start({ title: "Second" });
  for (let look = 0; look < 14; look += 1) await advance(6);
  assert.deepEqual([calls("kill").length, (await attempts())[1][1], await noteOfCard(2)], [0, "waiting", unread]);
});

for (const state of ["restarting", "starting"]) {
  test(`Herdr closed while a new conversation was ${state}: it opens once and the task goes to it`, async () => {
    await start();
    await closeForRestart("herdr.conversation=1");
    await query`insert into bot_conversations (bot, agent, run, state, terminal) values ('writer', 'claude', 1, ${state}, 't2')`;
    await rest();
    await rest();
    assert.deepEqual([calls("run").length, resumes(), sent().length], [1, [false], 1]);
  });
}

test("Herdr closed before the bot stopped: the restart starts over, once", async () => {
  await start();
  await query`insert into bot_conversations (bot, agent, run, state, terminal) values ('writer', 'claude', 1, 'restarting', 't2')`;
  await advance();
  assert.equal(calls("kill").length, 0);
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, sent().length], [1, 1, 1]);
});

test("a room message that arrives first in the new conversation doesn't open another one", async () => {
  await start();
  await query`insert into bot_conversations (bot, agent, run, state) values ('writer', 'claude', 1, 'open')`;
  record("writer", { type: "user", timestamp: new Date(Date.now() + 1000).toISOString(), message: { content: "[room team #1]\n\nUser: hi" } });
  await rest();
  assert.deepEqual([calls("kill").length, sent().length], [0, 1]);
});

test("nothing else goes to a bot whose new conversation is opening", async () => {
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  assert.equal((await readOpenDeliveries()).length, 1);
  await query`insert into bot_conversations (bot, agent, run, state) values ('writer', 'claude', 1, 'starting')`;
  assert.equal((await readOpenDeliveries()).length, 0);
});

test("a bot that worked meanwhile has to be free for 5 seconds again before the new conversation", async () => {
  await start();
  await advance();
  world.bots.writer = "working";
  await advance(6);
  world.bots.writer = "idle";
  await advance();
  assert.equal(calls("kill").length, 0);
  await advance(6);
  assert.equal(calls("kill").length, 1);
});

const exits = (code) => (args) => {
  if (args[0] === "get" && args.at(-1) === "t4") return { stdout: JSON.stringify({ created_ms: realNow(), exit_code: code }) };
  if (args[0] === "read") return { stdout: JSON.stringify({ text: "Not signed in" }) };
  return programs[args[0]]?.(args);
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

test("a new conversation that closes at once sends the card to Needs you with the reason", async () => {
  world.answerHc = exits(1);
  machine.nextStatus = "starting";
  await start();
  await rest();
  await settled();
  assert.deepEqual((await attempts())[0], [1, "failed", "Couldn't open a new conversation for writer. It closed right after starting: Not signed in"]);
});

test("a restart right after the new conversation doesn't fail the card", async () => {
  world.answerHc = exits(129);
  machine.nextStatus = "starting";
  let release;
  const waited = new Promise((resolve) => (release = resolve));
  world.onHc = (args) => (args[0] === "wait" ? waited : null);
  await start();
  await rest();
  live("writer").state = "finished";
  open("writer");
  release();
  await settled();
  assert.equal((await attempts())[0][1], "waiting");
});

test("a card that a bot started turns an offline bot on in a new conversation", async () => {
  live("writer").state = "finished";
  world.bots.writer = "offline";
  await start();
  await query`update task_changes set author_kind = 'bot', author = 'planner' where field = 'column' and value = 'doing'`;
  await advance();
  await advance(6);
  await rest();
  assert.deepEqual([resumes(), sent().length], [[false], 1]);
});

test("a card that waits before the one that turns the bot on doesn't share its conversation", async () => {
  live("writer").state = "finished";
  world.bots.writer = "offline";
  await start({ title: "Alpha" });
  await start({ title: "Beta" });
  await query`update task_changes set author_kind = 'bot', author = 'planner' where field = 'column' and value = 'doing' and task = 2`;
  await advance();
  await advance(6);
  await rest();
  assert.deepEqual([calls("kill").length, sent().length, (await attempts()).map(([, state]) => state)], [0, 1, ["sent", "waiting"]]);
  await answerTask("Alpha is done.\nRESULT: done");
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, resumes(), sent().length], [1, [false, false], 2]);
});

test("a card stopped while the new conversation opens still tells the user that the bot is off", async () => {
  world.answerHc = (args) => (args[0] === "run" ? { code: 1, stderr: "no space left" } : programs[args[0]]?.(args));
  await start();
  world.onHc = async (args) => {
    if (args[0] !== "kill") return;
    world.onHc = null;
    await t.stopTask(1);
  };
  await rest();
  await rest();
  assert.equal((await attempts())[0][1], "stopped");
  assert.deepEqual(world.notified.map(({ title, body }) => [title, body]), [["Couldn't open a new conversation for writer", "no space left"]]);
});

for (const [who, text, wrote] of [["another bot", '<hc from="t9 planner">hi</hc>', false], ["the user", "hi", true]]) {
  test(`in Devin, a message of ${who} ${wrote ? "counts" : "doesn't count"} as written by the user`, async () => {
    const devin = `${world.home}/.local/share/devin/cli`;
    mkdirSync(devin, { recursive: true });
    const message = JSON.stringify({ role: "user", content: text, metadata: { is_user_input: true } });
    execFileSync("sqlite3", [`${devin}/sessions.db`], {
      input: `create table sessions (id text, working_directory text, hidden integer, main_chain_id integer, last_activity_at integer);
      create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text);
      insert into sessions values ('one', '${folder("writer")}', 0, 1, 1);
      insert into message_nodes values ('one', 1, null, '${message}', ${Math.floor(realNow() / 1000)}, '{}');`,
    });
    assert.equal(await userWroteSince("devin", readBot("writer"), new Date(realNow() - 60 * minute)), wrote);
  });
}

const noteOfCard = async (id = 1) => noteFor((await t.readTasks()).find((task) => task.id === id), readBot("writer"));

test("the card says that text not sent holds it, until the text is gone", async () => {
  world.paint = () => painted("half a text");
  await start();
  assert.equal(await noteOfCard(), "Waiting for writer");
  await rest();
  assert.equal(await noteOfCard(), "Waiting: text not sent in the terminal of writer");
  world.bots.writer = "working";
  await advance();
  assert.equal(await noteOfCard(), "Waiting for writer");
  world.bots.writer = "idle";
  await rest();
  await advance(6);
  assert.equal(await noteOfCard(), "Waiting: text not sent in the terminal of writer");
  world.paint = () => painted("");
  await advance(6);
  assert.deepEqual([calls("kill").length, world.shared["bots.waits"]], [1, {}]);
});

test("the card says that work in the background holds it", async () => {
  command(3);
  answered(2);
  await start();
  await rest();
  assert.deepEqual([calls("kill").length, await noteOfCard()], [0, "Waiting: writer has work in the background"]);
});

test("a card stopped while text holds it leaves no reason for the next one", async () => {
  world.paint = () => painted("half a text");
  await start({ title: "First" });
  await rest();
  await t.stopTask(1);
  await advance();
  assert.deepEqual(world.shared["bots.waits"], {});
});

test("the reason of a stopped card doesn't stay on the next one", async () => {
  world.paint = () => painted("half a text");
  await start({ title: "First" });
  await start({ title: "Second" });
  await rest();
  assert.match(await noteOfCard(2), /text not sent/);
  await t.stopTask(1);
  world.paint = () => painted("");
  await advance(9);
  assert.equal(await noteOfCard(2), "Waiting for writer");
});

test("a bot that works shows no reason of before, and Herdr opens without old reasons", async () => {
  world.shared["bots.waits"] = { writer: "draft" };
  await start();
  world.bots.writer = "working";
  assert.equal(await noteOfCard(), "Waiting for writer");
  new RoomCourier().init(cx);
  assert.deepEqual(world.shared["bots.waits"], {});
});

const answerRoom = async (text) => {
  write("writer", "assistant", text);
  world.bots.writer = "idle";
  await advance();
};
const talkInRoom = async (count) => {
  await createRoom("team", ["writer", "planner"]);
  for (let number = 1; number <= count; number += 1) {
    await postMessage("team", "", `Question ${number}`, 0, ["writer"]);
    await advance();
    await answerRoom(`Answer ${number}`);
  }
};
const inNewConversation = () => query`insert into bot_conversations (bot, agent, run, state) values ('writer', 'claude', 1, 'open')`;
const record10 = /latest messages of this room that you already saw or wrote/;

test("the first room message in a new conversation carries what was said, and the next one doesn't", async () => {
  await talkInRoom(2);
  assert.doesNotMatch(sent().at(-1)[1], record10);
  await inNewConversation();
  await postMessage("team", "planner", "Meanwhile", 0, []);
  await postMessage("team", "", "Question 3", 0, ["writer"]);
  await advance();
  const first = sent().at(-1)[1];
  assert.match(first, record10);
  assert.ok(first.includes("User: Question 1\n\nwriter: Answer 1\n\nUser: Question 2\n\nwriter: Answer 2\n\n(From here on, the messages are new to you.)\n\nplanner: Meanwhile\n\nUser: Question 3\n\n"), first);
  assert.doesNotMatch(first, /left out/);
  await answerRoom("Answer 3");
  await postMessage("team", "", "Question 4", 0, ["writer"]);
  await advance();
  assert.doesNotMatch(sent().at(-1)[1], /Question 3|new conversation/);
});

test("the first room message in a new conversation says how many older ones it left out", async () => {
  await talkInRoom(7);
  await inNewConversation();
  await postMessage("team", "", "Question 8", 0, ["writer"]);
  await advance();
  const first = sent().at(-1)[1];
  assert.match(first, /\(4 older messages of this room were left out\.\)/);
  assert.match(first, /User: Question 3\n/);
  assert.doesNotMatch(first, /Answer 2/);
});

test("a bot new to the room gets no record in a new conversation", async () => {
  await createRoom("team", ["writer", "planner"]);
  await inNewConversation();
  await postMessage("team", "", "Hello", 0, ["writer"]);
  await advance();
  assert.doesNotMatch(sent().at(-1)[1], record10);
});

for (const [what, hold] of [["work in the background", () => (command(3), answered(2))]]) {
  test(`a card held by ${what} lets the room messages pass, and stays in line`, async () => {
    hold();
    await start();
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi @writer", 0, ["writer"]);
    await rest();
    await advance();
    assert.deepEqual([calls("kill").length, sent().length, (await attempts())[0][1]], [0, 1, "waiting"]);
    assert.match(sent()[0][1], /^\[room team #1\]/);
  });
}

for (const [what, prepare] of [["text not sent", () => {}], ["text not sent and work in the background", () => (command(3), answered(2))]]) {
  test(`${what} holds the card and the room, which says why, and both go on in order when the text is gone`, async () => {
    prepare();
    world.paint = () => painted("half a text");
    await start();
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi @writer", 0, ["writer"]);
    await rest();
    await advance();
    await advance(60);
    assert.deepEqual([calls("kill").length, sent().length], [0, 0]);
    const room = new RoomChat();
    room.init(cx);
    selectRoom("team");
    room.render(cx);
    await settle();
    assert.ok(texts(room.render(cx)).includes("writer · Waiting: text not sent in its terminal"));
    assert.deepEqual(roomFor([], await readDeliveries("team"), []).activity, [{ text: "writer · Waiting: text not sent in its terminal", alert: false }]);
    world.paint = () => painted("");
    ahead += 40 * minute;
    await rest();
    await rest();
    assert.deepEqual([calls("kill").length, sent().length], [1, 1]);
    assert.match(sent()[0][1], /^\[task #1\]/);
    await answerTask("Done.\nRESULT: done");
    await rest();
    await rest();
    assert.match(sent()[1][1], /^\[room team #1\]/);
  });
}


test("a bot that turns off after its terminal can't be read still starts for the card, with a room message in line", async () => {
  world.paint = () => ({ code: 1 });
  await start();
  await query`update task_changes set author_kind = 'bot', author = 'planner' where field = 'column' and value = 'doing'`;
  await rest();
  live("writer").state = "finished";
  world.bots.writer = "offline";
  world.paint = () => painted("");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await rest();
  await rest();
  assert.deepEqual([calls("run").length, (await attempts())[0][1]], [1, "sent"]);
});

test("a busy room doesn't keep the card waiting after the work in the background ends", async () => {
  command(3);
  answered(2);
  await start();
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "One @writer", 0, ["writer"]);
  await rest();
  await advance();
  assert.match(sent()[0][1], /^\[room team #1\]/);
  await postMessage("team", "", "Two @writer", 0, ["writer"]);
  record("writer", { type: "user", timestamp: new Date(Date.now()).toISOString(), origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>" } });
  await advance(6);
  await answerRoom("Hi");
  await rest();
  await rest();
  assert.match(sent()[1][1], /^\[task #1\]/);
});

test("a room message posted during the restart stays behind the card", async () => {
  command(3);
  answered(2);
  await start();
  await rest();
  record("writer", { type: "user", timestamp: new Date(Date.now()).toISOString(), origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>" } });
  await createRoom("team", ["writer", "planner"]);
  world.onHc = async (args) => {
    if (args[0] !== "kill") return;
    world.onHc = null;
    await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  };
  await rest();
  await rest();
  assert.match(sent()[0][1], /^\[task #1\]/);
});

const failures = {
  "the screen": () => (world.paint = () => ({ code: 1 })),
};

for (const [what, fail] of Object.entries(failures)) {
  test(`after the app saw text not sent, a failed reading of ${what} keeps the reason and holds the room`, async () => {
    world.paint = () => painted("half a text");
    await start();
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi @writer", 0, ["writer"]);
    await rest();
    fail();
    for (let look = 0; look < 15; look += 1) {
      await advance(6);
      await advance();
      assert.deepEqual([sent().length, await noteOfCard()], [0, "Waiting: text not sent in the terminal of writer"]);
    }
    assert.deepEqual([(await attempts())[0][1], wayToContinue("writer")], ["waiting", null]);
  });

  test(`a card and a room wait while ${what} can't be read, say why, and go on in order when it can`, async () => {
    const program = world.answerHc;
    fail();
    await start();
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi @writer", 0, ["writer"]);
    await rest();
    assert.equal(await noteOfCard(), "Waiting for writer");
    for (let look = 0; look < 15; look += 1) await advance(6);
    assert.deepEqual([calls("kill").length, sent().length, await noteOfCard()], [0, 0, unread]);
    assert.deepEqual(courier.waitingBots, []);
    Object.assign(world, { answerHc: program, paint: () => painted("") });
    await rest();
    await rest();
    assert.deepEqual([calls("kill").length, sent().map(([, text]) => text.split("\n")[0])], [1, ["[task #1] Fix it"]]);
  });

  test(`Restart anyway, with ${what} not read, restarts the bot once and only after the press`, async () => {
    fail();
    await start();
    for (let look = 0; look < 4; look += 1) await advance(6);
    const way = actionsFor((await t.readTasks())[0], readBot("writer")).find(({ id }) => id === "continue-anyway");
    assert.deepEqual([way.label, calls("kill").length], ["Restart and lose any text", 0]);
    way.press();
    await rest();
    await rest();
    assert.equal(calls("kill").length, 1);
  });
}

test("a terminal that doesn't say when it opened holds the restart with its own reason, and text there still counts", async () => {
  const program = world.answerHc;
  world.answerHc = (args) => (args[0] === "get" ? { code: 1, stdout: "", stderr: "timeout" } : programs[args[0]]?.(args));
  await start();
  await createRoom("team", ["writer", "planner"]);
  for (let look = 0; look < 15; look += 1) await advance(6);
  assert.deepEqual([calls("kill").length, await noteOfCard(), wayToContinue("writer")], [0, "Waiting: can't check if writer has work in the background", null]);
  world.paint = () => painted("half a text");
  await rest();
  assert.deepEqual([calls("kill").length, await noteOfCard()], [0, "Waiting: text not sent in the terminal of writer"]);
  Object.assign(world, { answerHc: program, paint: () => painted("") });
  await rest();
  await rest();
  assert.equal(calls("kill").length, 1);
});

test("Restart and lose any text is only for the change that asked", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  wayToContinue("writer").press();
  await query`delete from model_changes`;
  await advance();
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
});

const phoneLoop = async () => {
  world.writeTextFile = (path, text) => writeFileSync(path, text);
  const phone = new PhonePage();
  phone.init({ timer: { every() {} } }, () => ({ bots: [{ ...readBot("writer"), last: null }], roomRow: () => null, waiting: [] }));
  mkdirSync(join(appHome(), "mods/bots/phone"), { recursive: true });
  writeFileSync(join(appHome(), "mods/bots/phone/server.pl"), `print '{"address":"192.168.1.10","router":"aa:bb:cc:dd:ee:ff"}' if $ARGV[0] eq '--network';\n`);
  assert.equal(await phoneFiles.turnOn(), null);
  const folder = join(appHome(), "bots-phone");
  mkdirSync(join(folder, "messages"), { recursive: true });
  writeFileSync(join(folder, "config.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(folder, "config.json"), "utf8")), since: Date.now() - 1000 }));
  const id = randomUUID();
  writeFileSync(join(folder, "messages", `${id}.json`), JSON.stringify({ id, bot: "writer", text: "Are you there?", time: Date.now(), state: "waiting" }));
  return () => phone.follow(cx);
};
const chatLoop = async () => {
  const chat = await openChat("writer");
  chat.enqueue("writer", "Are you there?", null);
  return () => chat.deliverWaiting(cx);
};

for (const [queue, open] of [["direct message", chatLoop], ["message from the phone", phoneLoop]]) {
  for (const first of ["message", "restart", "message, still reading,"]) {
    test(`Restart and lose any text keeps a ${queue} for the new terminal, when the ${first} looks first`, async (context) => {
      const { writeTextFile } = world;
      context.after(() => (world.writeTextFile = writeTextFile));
      const address = readBot("writer").address;
      world.paint = (shown) => (shown === address ? { stdout: "Select model" } : painted(""));
      const deliver = await open();
      await request();
      const read = async () => (await deliver(), await settle());
      const orders = { message: [read, () => advance()], restart: [() => advance(), read], "message, still reading,": [async () => void (await deliver()), () => courier.advance(), settle] };
      const ordered = orders[first];
      const pass = async (seconds) => {
        for (let step = 0; step < seconds / 1.5; step += 1) {
          ahead += 1500;
          for (const run of ordered) await run();
        }
      };
      await pass(20);
      assert.deepEqual([calls("kill").length, sent()], [0, []]);
      const way = wayToContinue("writer");
      assert.equal(way.label, "Restart and lose any text");
      way.press();
      await pass(30);
      assert.deepEqual([calls("kill").length, sent().map(([to, text]) => [to === address, text])], [1, [[false, "Are you there?"]]]);
    });
  }
}

test("Restart and lose any text also counts when it is pressed while a direct message is being read", async () => {
  const address = readBot("writer").address;
  let pressDuring = false;
  world.paint = (shown) => {
    if (pressDuring) wayToContinue("writer")?.press();
    return shown === address ? { stdout: "Select model" } : painted("");
  };
  const deliver = await chatLoop();
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  ahead += 6000;
  pressDuring = true;
  deliver();
  await settle();
  pressDuring = false;
  const turn = hold("writer");
  await advance();
  release(turn);
  assert.deepEqual([calls("kill").length, sent()], [0, []]);
  for (let look = 0; look < 4; look += 1) await advance(6);
  assert.equal(calls("kill").length, 1);
});

test("messages that are read again and again don't keep a restart from saying that it waits", async () => {
  world.paint = () => ({ stdout: "Select model" });
  await request();
  for (let step = 0; step < 14; step += 1) {
    const turn = step % 2 ? hold("writer") : null;
    await advance(1.5);
    if (turn) release(turn);
  }
  assert.equal(wayToContinue("writer")?.label, "Restart and lose any text");
});

test("the button is the one of the restart since the change starts to wait", async () => {
  world.paint = () => ({ stdout: "Select model" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.equal(wayToContinue("writer").label, "Continue anyway");
  await request();
  await advance();
  assert.equal(wayToContinue("writer").label, "Restart and lose any text");
});

async function continueSending() {
  world.paint = () => ({ stdout: "Select model" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.equal(wayToContinue("writer").label, "Continue anyway");
  wayToContinue("writer").press();
  assert.equal(await canSendTo(readBot("writer")), true);
}

const waitings = {
  "a change of model": {
    begin: () => request(),
    async shown() {
      const history = new ModelHistory();
      history.init();
      const [change] = await query`select * from model_changes`;
      return texts(history.waiting(change, readBot("writer")));
    },
  },
  "a card in a new conversation": {
    begin: () => start(),
    async shown() {
      const [task] = await t.readTasks();
      return [await noteOfCard(), ...actionsFor(task, readBot("writer")).map(({ label }) => label)];
    },
  },
};

for (const [what, { begin, shown }] of Object.entries(waitings)) {
  test(`after Continue anyway, ${what} says why it waits, with the ways out, and restarts once`, async () => {
    const closed = readBot("writer").address;
    await continueSending();
    await begin();
    await rest();
    await advance(6);
    assert.equal(await canSendTo(readBot("writer")), true);
    const during = await shown();
    assert.ok([unread, "Open terminal", "Restart and lose any text"].every((text) => during.includes(text)), during.join(" | "));
    for (let look = 0; look < 6; look += 1) await advance(6);
    const later = await shown();
    assert.ok([unread, "Open terminal", "Restart and lose any text"].every((text) => later.includes(text)), later.join(" | "));
    assert.deepEqual([await canSendTo(readBot("writer")), calls("kill").length, sent()], [false, 0, []]);
    world.paint = (address) => (address === closed ? { stdout: "Select model" } : painted(""));
    wayToContinue("writer").press();
    for (let look = 0; look < 4; look += 1) await advance(6);
    assert.equal(calls("kill").length, 1);
    assert.ok(sent().every(([address]) => address !== closed));
  });
}

test("the room says why a restart waits after Continue anyway, with the ways out", async () => {
  await createRoom("team", ["writer", "planner"]);
  await continueSending();
  await request();
  await rest();
  await advance(6);
  const notices = new RoomChat().notices([readBot("writer")], []);
  const shown = notices.flatMap((notice) => texts(notice)).join(" ");
  assert.match(shown, /Can't see the text box in the terminal of writer.*Restart and lose any text.*Open terminal/);
});

const withoutAnswer = {
  "a change that another one replaced": {
    begin: () => request(),
    replace: () => query`update model_changes set state = 'replaced'`.then(() => request({ model: "haiku", label: "Haiku" })),
  },
  "a change that was cancelled": {
    begin: () => request(),
    replace: async () => {
      const [change] = await query`select * from model_changes`;
      await cancelChange(change);
      await advance(1);
      await request();
    },
  },
  "a card that was stopped": {
    begin: () => start(),
    replace: async () => {
      await t.stopTask(1);
      await advance(1);
      await start();
    },
  },
};

for (const [what, { begin, replace }] of Object.entries(withoutAnswer)) {
  test(`a restart allowed in the first seconds of ${what} doesn't count for the next one`, async () => {
    world.paint = () => ({ stdout: "Select model" });
    await canSendTo(readBot("writer"));
    ahead += 2000;
    await canSendTo(readBot("writer"));
    await begin();
    await advance();
    assert.equal(wayToContinue("writer").label, "Restart and lose any text");
    wayToContinue("writer").press();
    await replace();
    for (let look = 0; look < 6; look += 1) await advance(6);
    assert.deepEqual([calls("kill").length, wayToContinue("writer")?.label], [0, "Restart and lose any text"]);
  });
}

test("work in the background after the restart was allowed keeps the messages for the new terminal", async () => {
  const program = world.answerHc;
  world.paint = () => ({ stdout: "Select model" });
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  wayToContinue("writer").press();
  world.answerHc = (args) => (args[0] === "get" ? { code: 1, stdout: "", stderr: "timeout" } : programs[args[0]]?.(args));
  for (let look = 0; look < 3; look += 1) await advance(6);
  const history = new ModelHistory();
  history.init();
  const [change] = await query`select * from model_changes where state = 'waiting'`;
  const shown = texts(history.waiting(change, readBot("writer")));
  assert.ok(shown.includes("Waiting: can't check if writer has work in the background"), shown.join(" | "));
  assert.ok(shown.includes("Cancel") && !shown.includes("Continue anyway"));
  assert.deepEqual([wayToContinue("writer"), await canSendTo(readBot("writer")), calls("kill").length], [null, false, 0]);
  world.answerHc = program;
  for (let look = 0; look < 3; look += 1) await advance(6);
  assert.equal(calls("kill").length, 1);
});

test("a bot that starts to work after the restart was allowed doesn't hold its messages without a reason", async () => {
  world.paint = () => ({ stdout: "Select model" });
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  wayToContinue("writer").press();
  world.bots.writer = "working";
  await advance();
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.equal(wayToContinue("writer")?.label, "Continue anyway");
});

test("the phone says why a room message waits behind a restart, also after Continue anyway", async () => {
  await createRoom("team", ["writer", "planner"]);
  await continueSending();
  await request();
  await rest();
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await advance(6);
  assert.equal(roomFor([], await readDeliveries("team"), []).activity[0].text, "writer · Waiting: can't see the text box in its terminal");
});

test("the conversation says why the messages for a new agent wait, with the ways out, and only once", async () => {
  world.paint = () => ({ stdout: "Select model" });
  const chat = await openChat("writer");
  const footer = () => texts(chat.footer(readBot("writer"), null)).join(" | ");
  assert.doesNotMatch(footer(), /text box/);
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.match(footer(), /Can't see the text box in the terminal of writer.*Continue anyway.*Open terminal/);
  chat.enqueue("writer", "Hi", null);
  assert.doesNotMatch(footer(), /text box/);
  chat.outgoing.writer[0].state = "checking";
  assert.match(footer(), /text box/);
  const checking = texts(chat.pending(readBot("writer"), chat.outgoing.writer[0])).join(" | ");
  assert.match(checking, /Checking if it arrived/);
  assert.doesNotMatch(checking, /Continue anyway|Open terminal/);
  chat.outgoing.writer = [];
  world.bots.writer = "working";
  assert.doesNotMatch(footer(), /text box/);
});

test("the notice of the terminal leaves the conversation when nothing waits any more", async () => {
  world.paint = () => ({ stdout: "Select model" });
  const chat = await openChat("writer");
  let drawings = 0;
  const window = { notify: () => (drawings += 1) };
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  assert.match(texts(chat.footer(readBot("writer"), null)).join(" | "), /text box/);
  chat.clearOldNotice(window);
  assert.equal(drawings, 0);
  ahead += 60000;
  chat.clearOldNotice(window);
  chat.clearOldNotice(window);
  assert.equal(drawings, 1);
  assert.doesNotMatch(texts(chat.footer(readBot("writer"), null)).join(" | "), /text box/);
});

test("after a restart that was allowed, the new terminal receives at once", async () => {
  const closed = readBot("writer").address;
  world.paint = (address) => (address === closed ? { stdout: "Select model" } : painted(""));
  await request();
  for (let look = 0; look < 4; look += 1) await advance(6);
  wayToContinue("writer").press();
  await advance(6);
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  assert.notEqual(readBot("writer").address, closed);
  assert.equal(await canSendTo(readBot("writer")), true);
});

test("a cut screen is read again before the restart, so the text that it hid stays", async () => {
  let looks = 0;
  world.paint = () => {
    looks += 1;
    return looks === 1 ? { stdout: "Hello" } : painted("half a text");
  };
  await start();
  for (let look = 0; look < 5; look += 1) await advance(6);
  assert.deepEqual([looks > 1, calls("kill").length, await noteOfCard()], [true, 0, "Waiting: text not sent in the terminal of writer"]);
});

test("a change of model waits while the screen has no box, and the profile says why, with the ways out", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await request();
  for (let look = 0; look < 15; look += 1) await advance(6);
  const history = new ModelHistory();
  history.init();
  const [change] = await query`select * from model_changes`;
  const shown = history.waiting(change, readBot("writer"));
  assert.deepEqual([calls("kill").length, await states(), world.notified.length], [0, ["waiting"], 0]);
  assert.ok(texts(shown).includes(unread));
  assert.ok(["Open terminal", "Restart and lose any text", "Cancel"].every((label) => texts(shown).includes(label)));
  world.paint = () => painted("");
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

test("the reading of the screen ends when the box arrives, also in two parts, and doesn't wait for the program", () => {
  const program = `${world.home}/screen.sh`;
  writeFileSync(program, `printf 'Hello\\n${"─".repeat(20)}\\n'; sleep 0.2; printf '> half\\n${"─".repeat(20)}\\n'; exec sleep 20`);
  const start = realNow();
  const screen = execFileSync("perl", ["-e", watch, "sh", program], { encoding: "utf8" });
  assert.match(screen, /> half\n─{20}/);
  assert.ok(realNow() - start < 5000);
});

test("the Mac may sleep while a card and a room wait for text not sent, and not for other reasons", async () => {
  world.paint = () => painted("half a text");
  await start();
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await advance();
  assert.deepEqual([...new Set(courier.waitingBots)], ["writer"]);
  await advance(6);
  await advance();
  assert.deepEqual([sent().length, courier.waitingBots], [0, []]);
  world.paint = () => painted("");
  command(3);
  answered(2);
  await advance(6);
  await advance();
  assert.deepEqual([...new Set(courier.waitingBots)], ["writer"]);
});

test("many new messages leave room for the record of the room", async () => {
  await talkInRoom(1);
  await inNewConversation();
  for (let number = 1; number <= 12; number += 1) await postMessage("team", "planner", `News ${number}`, 0, []);
  await postMessage("team", "", "Question 2", 0, ["writer"]);
  await advance();
  assert.match(sent().at(-1)[1], record10);
  assert.doesNotMatch(sent().at(-1)[1], /left out/);
});

test("a card that only waits for its turn still goes before a newer room message", async () => {
  await start();
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await rest();
  await rest();
  assert.match(sent()[0][1], /^\[task #1\]/);
});

test("another agent receives only the conversation after a /clear", async () => {
  record("writer", { type: "user", timestamp: at(10), message: { content: "Words of the old conversation" } });
  utimesSync(`${transcript("writer")}/s.jsonl`, new Date(realNow() - 10 * minute), new Date(realNow() - 10 * minute));
  appendFileSync(`${transcript("writer")}/other.jsonl`, `${JSON.stringify({ type: "user", uuid: "new", timestamp: at(2), message: { content: "Words of the new one" } })}\n`);
  await changeBot(readBot("writer"), "devin", {});
  await deliverHandoff(readBot("writer"));
  assert.match(sent().at(-1)[1], /Words of the new one/);
  assert.doesNotMatch(sent().at(-1)[1], /old conversation/);
});

test("another agent receives only the current conversation", async () => {
  record("writer", { type: "user", timestamp: at(10), message: { content: "Words of the old conversation" } });
  await query`insert into bot_conversations (bot, agent, run, state, created_at) values ('writer', 'claude', 1, 'open', ${at(5)})`;
  record("writer", { type: "user", timestamp: at(2), message: { content: "Words of the new one" } });
  await changeBot(readBot("writer"), "devin", {});
  await deliverHandoff(readBot("writer"));
  assert.match(sent().at(-1)[1], /Words of the new one/);
  assert.doesNotMatch(sent().at(-1)[1], /old conversation/);
});

test("a new conversation of another agent doesn't cut the one of Claude Code", async () => {
  await query`insert into bot_conversations (bot, agent, run, state) values ('writer', 'devin', 1, 'open')`;
  live("writer").state = "finished";
  world.bots.writer = "offline";
  await startBot(readBot("writer"));
  assert.deepEqual(resumes(), [true]);
});

test("a bot that restarts before it writes in the new conversation doesn't go back to the old one", async () => {
  await start();
  await query`insert into bot_conversations (bot, agent, run, state) values ('writer', 'claude', 1, 'open')`;
  live("writer").state = "finished";
  world.bots.writer = "offline";
  await startBot(readBot("writer"));
  assert.deepEqual(resumes(), [false]);
});

test("the change waits for an answer of the user, a subagent, a handoff, a rest and the pause", async () => {
  const waits = async () => {
    await rest();
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  };
  await request();
  world.bots.writer = "blocked";
  await waits();
  world.bots.writer = "idle";
  world.shared["bots.handoffs"] = { writer: { previous: "devin" } };
  courier.handing.add("writer");
  await waits();
  world.shared["bots.handoffs"] = {};
  await pauseAll();
  await waits();
  await continueAll();
  record("writer", { type: "assistant", message: { content: [{ type: "tool_use", id: "call", name: "Agent", input: { description: "Look" } }] } });
  record("writer", { type: "user", toolUseResult: { isAsync: true, agentId: "a1" }, message: { content: [{ type: "tool_result", tool_use_id: "call", content: "started" }] } });
  await waits();
  record("writer", { type: "user", origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>" } });
  await rest();
  await advance(6);
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

for (const [what, prompt] of [["a text", "hi you\x1b[0m\x1b[7m \x1b[0m"], ["a second line", "\r\n\r\n  b"], ["a command with its hint", "/model\x1b[0m\x1b[7m \x1b[0m\x1b[2m[model]\x1b[0m"]]) {
  test(`${what} that the user typed and did not send holds the change until it is gone`, async () => {
    world.paint = () => painted(prompt);
    await request();
    await rest();
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
    world.paint = () => painted("");
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });
}

for (const [what, screen] of [
  ["a suggestion of Claude Code", painted("\x1b[0m\x1b[2mrun the tests\x1b[0m")],
  ["a suggestion with the cursor on it", painted("\x1b[0m\x1b[7mr\x1b[0m\x1b[2mun the tests\x1b[0m")],
  ["a computer where hc is not found", { code: 127 }],
]) {
  test(`${what} doesn't hold the change`, async () => {
    world.paint = () => screen;
    await request();
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });
}

test("a screen that did not arrive in time is read again before the bot stops", async () => {
  world.paint = () => ({ stdout: "" });
  await request();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  world.paint = () => painted("");
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

const at = (minutes) => new Date(realNow() - minutes * minute).toISOString();
const command = (minutes) => record("writer", { type: "user", timestamp: at(minutes), toolUseResult: { backgroundTaskId: "b1" }, message: { content: [{ type: "tool_result", tool_use_id: "c1", content: "running" }] } });
const answered = (minutes) => record("writer", { type: "assistant", timestamp: at(minutes), message: { content: [{ type: "text", text: "It runs in the background." }] } });

for (const [what, since, started] of [["a turn of 40 minutes", 40, 1], ["a turn without a known start", null, 1], ["a command that says nothing for 40 minutes", 45, 40]]) {
  test(`${what} that left a command running holds the change for 30 minutes after it ends`, async () => {
    world.bots.writer = "working";
    world.reports = { writer: "1 shell still running" };
    world.since = { writer: since && realNow() - since * minute };
    command(started);
    answered(0);
    await request();
    await rest();
    ahead += 28 * minute;
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
    record("writer", { type: "system", subtype: "away_summary", timestamp: new Date(Date.now()).toISOString(), content: "The bot waits." });
    ahead += 2 * minute;
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });
}

const inOther = (entry) => appendFileSync(`${transcript("writer")}/other.jsonl`, `${JSON.stringify({ uuid: String(Math.random()), ...entry })}\n`);
const clearAndAnswer = (minutes) => inOther({ type: "assistant", timestamp: at(minutes), message: { content: [{ type: "text", text: "A new conversation." }] } });
const agentCall = () => ({ type: "assistant", timestamp: at(3), message: { content: [{ type: "tool_use", id: "call", name: "Agent", input: { description: "Look" } }] } });
const agentStart = () => ({ type: "user", timestamp: at(3), toolUseResult: { isAsync: true, agentId: "b1" }, message: { content: [{ type: "tool_result", tool_use_id: "call", content: "started" }] } });

for (const [what, start] of [["command", () => command(3)], ["subagent", () => [agentCall(), agentStart()].forEach((entry) => record("writer", entry))]]) {
  const prepareTwo = async () => {
    start();
    answered(6);
    clearAndAnswer(0);
    utimesSync(`${transcript("writer")}/s.jsonl`, new Date(realNow() - 2 * minute), new Date(realNow() - 2 * minute));
    await request();
    await rest();
    ahead += 26 * minute;
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  };

  test(`a ${what} started before a /clear holds the change until 30 minutes pass`, async () => {
    await prepareTwo();
    ahead += 4 * minute;
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });

  test(`a ${what} started before a /clear stops holding when its end is in the new conversation`, async () => {
    await prepareTwo();
    inOther({ type: "user", timestamp: new Date(Date.now()).toISOString(), origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>" } });
    ahead += 10000;
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });
}

const stopped = (id, message = `Successfully stopped task: ${id} (npm test)`) => record("writer", { type: "user", timestamp: at(1), toolUseResult: { message, task_id: id, task_type: "local_bash", command: "npm test" }, message: { content: [{ type: "tool_result", tool_use_id: "stop", content: message }] } });

for (const [what, start] of [["command", () => command(3)], ["subagent", () => [agentCall(), agentStart()].forEach((entry) => record("writer", entry))]]) {
  test(`a ${what} that the bot stopped doesn't hold the change`, async () => {
    start();
    stopped("b1");
    answered(0);
    await request();
    await rest();
    assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
  });
}

test("a stop of another command, or one that failed, still holds the change", async () => {
  command(3);
  stopped("b2");
  stopped("b1", "No task found with ID: b1");
  answered(0);
  await request();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
});

test("the 30 minutes count from the last answer, also when it is not in the current conversation", async () => {
  command(3);
  clearAndAnswer(29);
  answered(0);
  utimesSync(`${transcript("writer")}/s.jsonl`, new Date(realNow() - minute), new Date(realNow() - minute));
  await request();
  await rest();
  ahead += 5 * minute;
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
});

test("a command older than a day still holds the change just after an answer", async () => {
  live("writer").created_ms = realNow() - 2000 * minute;
  command(1500);
  answered(0);
  await request();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
});

test("a command of a terminal that already closed doesn't hold the change", async () => {
  command(40);
  answered(0);
  inOther({ type: "user", timestamp: at(20), toolUseResult: { backgroundTaskId: "b2" }, message: { content: [{ type: "tool_result", tool_use_id: "c2", content: "running" }] } });
  live("writer").created_ms = realNow() - 10 * minute;
  await request();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

test("a bot whose agent is not installed is not stopped, and the user is told", async () => {
  world.knownAgents = [];
  await request();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await saved(), world.notified.length], [0, ["failed"], null, 1]);
});

for (const [failures, runs, status, told] of [[1, 2, "idle", 0], [2, 2, "offline", 1]]) {
  test(`a start that fails ${failures} time(s) is tried twice at most`, async () => {
    let failed = 0;
    world.answerHc = (args) => (args[0] === "run" && failed++ < failures ? { code: 1, stderr: "temporary" } : programs[args[0]]?.(args));
    await request();
    await rest();
    await rest();
    assert.deepEqual([calls("run").length, readBot("writer").status, world.notified.length, await states()], [runs, status, told, ["applied"]]);
  });
}

test("a start that failed only in the answer is not repeated", async () => {
  world.answerHc = (args) => {
    const answer = programs[args[0]]?.(args);
    return args[0] === "run" ? { code: 1, stderr: "timeout" } : answer;
  };
  await request();
  await rest();
  assert.deepEqual([calls("run").length, readBot("writer").status, world.notified.length], [1, "idle", 0]);
});

test("a permission removed during the restart drops the change that goes back to the line", async () => {
  await request();
  await advance();
  world.afterExec = async (sql) => {
    if (!sql.includes("'restarting', terminal")) return;
    world.afterExec = null;
    world.bots.writer = "working";
    await refuse("planner", "models");
  };
  await advance(6);
  world.bots.writer = "idle";
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await saved()], [0, ["dropped"], null]);
});

test("after a pause, the bot has to be free for 5 seconds again", async () => {
  await request();
  await advance();
  await pauseAll();
  await advance(10);
  await continueAll();
  await advance();
  assert.equal(calls("kill").length, 0);
  await advance(6);
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

test("a work that never ends doesn't hold the bot for ever", async () => {
  const turn = hold("writer");
  ahead += 301000;
  await new Promise((resolve) => setTimeout(resolve, 2300));
  assert.equal(isHeld("writer"), false);
  release(turn);
});

test("a pause that comes in the last moment holds the change", async () => {
  await request();
  await advance();
  world.beforeExec = async (sql) => {
    if (!sql.includes("'restarting', terminal")) return;
    world.beforeExec = null;
    await pauseAll();
  };
  await advance(6);
  assert.deepEqual([calls("kill").length, await states(), await saved()], [0, ["waiting"], null]);
});

test("a bot that starts to work in the last moment is not stopped", async () => {
  await request();
  await advance();
  world.afterExec = (sql) => {
    if (sql.includes("'restarting', terminal")) world.bots.writer = "working";
  };
  await advance(6);
  world.afterExec = null;
  assert.deepEqual([calls("kill").length, await states(), await saved()], [0, ["waiting"], null]);
});

test("a bot that is off keeps off, and starts with the new model", async () => {
  await programs.kill(["kill", "t2"]);
  await request();
  await advance();
  assert.deepEqual([calls("run").length, await states(), await saved()], [0, ["applied"], { model: "opus", effort: "high" }]);
  await startBot(readBot("writer"));
  assert.deepEqual(calls("run")[0].slice(-4), ["--model", "opus", "--effort", "high"]);
});

test("a bot that the app doesn't show yet is not taken for one that is off", async () => {
  await request();
  world.bots.writer = "offline";
  await advance();
  await advance(6);
  assert.deepEqual([await states(), await saved(), calls("run").length], [["waiting"], null, 0]);
});

test("the choice of the user cancels the request that waits, also when it is the current model", async () => {
  await request();
  await changeBot(readBot("writer"), "claude", { model: "sonnet", effort: "", label: "Sonnet" });
  assert.deepEqual([await states(), (await saved()).model], [["dropped", "applied"], "sonnet"]);
  const [, own] = await query`select author_kind, author, previous_label, label from model_changes order by id`;
  assert.deepEqual(own, { author_kind: "user", author: "", previous_label: "", label: "Sonnet" });
  await request();
  await changeBot(readBot("writer"), "claude", { model: "sonnet", effort: "", label: "Sonnet" });
  await rest();
  assert.deepEqual([await states(), (await saved()).model, calls("run").length], [["dropped", "applied", "dropped"], "sonnet", 2]);
});

test("a bot on Antigravity restarts in the same conversation with the model asked for, and has Undo", async () => {
  world.knownAgents = [{ key: "antigravity", installed: true, run: ["agy"] }];
  await saveAgent("writer", "antigravity");
  const session = `${world.home}/.gemini/antigravity-cli`;
  mkdirSync(`${session}/brain/abc-1/.system_generated/logs`, { recursive: true });
  writeFileSync(`${session}/history.jsonl`, `${JSON.stringify({ display: "Hi", timestamp: 1, workspace: folder("writer"), conversationId: "abc-1" })}\n`);
  writeFileSync(`${session}/brain/abc-1/.system_generated/logs/transcript_full.jsonl`, `${JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-25T00:00:00Z", content: "<USER_REQUEST>\nHi\n</USER_REQUEST>" })}\n`);
  await saveModels("antigravity", [{ id: "", levels: [{ id: "", name: "" }] }, { id: "gemini-4-hydrogen", levels: [{ id: "gemini-4-hydrogen-low", name: "Gemini Hydrogen Low" }] }]);
  await request({ agent: "antigravity", model: "gemini-4-hydrogen", effort: "gemini-4-hydrogen-low", label: "Gemini Hydrogen Low" });
  await rest();
  assert.deepEqual([await states(), calls("kill").length], [["applied"], 1]);
  assert.match(calls("run").at(-1).join(" "), / agy --mode auto --conversation abc-1 --model gemini-4-hydrogen-low$/);
  assert.equal((await profileOf("writer")).has("undo-model-change"), true);
});

test("another agent cancels the request too", async () => {
  world.knownAgents = [{ key: "devin", installed: true, run: ["devin"] }];
  await request();
  await changeBot(readBot("writer"), "devin", { model: "", effort: "", label: "" });
  assert.deepEqual(await states(), ["dropped"]);
});

for (const moment of ["'restarting', terminal", "temp table saved"]) {
  test(`the choice of the user wins when it comes while the app applies (${moment})`, async () => {
    await request();
    await advance();
    let own;
    world.beforeExec = (sql) => {
      if (!sql.includes(moment)) return;
      world.beforeExec = null;
      own = changeBot(readBot("writer"), "claude", { model: "sonnet", effort: "", label: "Sonnet" });
    };
    await advance(6);
    await own;
    await rest();
    assert.deepEqual([(await saved()).model, live("writer").address, machine.terminals.filter(({ name, state }) => name === "writer" && state === "live").length], ["sonnet", "t5", 1]);
    assert.deepEqual(calls("run").at(-1).slice(-2), ["--model", "sonnet"]);
  });
}

test("a request that comes while the user changes the model waits for the end", async () => {
  const turn = hold("writer");
  await request();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  release(turn);
  await rest();
  assert.deepEqual(await states(), ["applied"]);
});

test("closed before the bot stopped, the change waits again and restarts it once", async () => {
  await request({ state: "restarting", terminal: "t2" });
  world.shared["bots.held"] = { writer: { id: "another", until: Date.now() + 10000 } };
  courier = new RoomCourier();
  courier.init(cx);
  await advance();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, await states()], [1, 1, ["applied"]]);
});

test("closed after the bot stopped, the change starts it once", async () => {
  await request({ state: "restarting", terminal: "t2" });
  await closeForRestart("herdr.model-change=1");
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, await states(), (await saved()).model], [0, 1, ["applied"], "opus"]);
});

test("closed after the bot started again, the change only ends, also when the bot closed since then", async () => {
  await request({ state: "starting", terminal: "t2" });
  programs.kill(["kill", "t2"]);
  open("writer", "herdr.model-change=1");
  programs.kill(["kill", "t4"]);
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, await states()], [0, 0, ["applied"]]);
});

test("closed just before the start, the change starts the bot once, also while everything is paused", async () => {
  await request({ state: "starting", terminal: "t2" });
  await closeForRestart("herdr.model-change=1");
  await pauseAll();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, calls("run").length, await states()], [0, 1, ["applied"]]);
});

const reload = async () => {
  courier = new RoomCourier();
  world.shared["bots.held"] = {};
  courier.init(cx);
  await settle();
};
const attempt = async (work) => {
  try {
    await work();
  } catch (error) {
    return error.message;
  }
  return null;
};
const sonnet = { model: "sonnet", effort: "", label: "Sonnet" };
const follow = async (seconds = 8) => {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    courier.followStarts(cx);
    await settle();
  }
};
const cutWhileSaving = async (sql) => {
  const { promise, resolve } = Promise.withResolvers();
  world.beforeExec = (text) => {
    if (!text.includes(sql)) return null;
    resolve();
    return new Promise(() => {});
  };
  changeBot(readBot("writer"), "claude", sonnet);
  await promise;
  world.beforeExec = null;
  await reload();
};
const marksOf = (address) => machine.terminals.find((terminal) => terminal.address === address).labels ?? {};

test("a bot that the user closed before the app marked its terminal stays closed, and starts later with the new model", async () => {
  await request({ state: "restarting", terminal: "t2" });
  programs.kill(["kill", "t2"]);
  for (let look = 0; look < 4; look += 1) await rest();
  assert.deepEqual([calls("run").length, await states(), (await saved()).model], [0, ["applied"], "opus"]);
});

test("Herdr closed after the user's change closed the terminal: the bot opens with the model of before, and the user is told", async () => {
  await cutWhileSaving("insert or replace into bot_models");
  assert.equal(readBot("writer").status, "offline");
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status, await saved(), world.notified.map(({ title }) => title)], [1, "idle", null, ["Couldn't change writer"]]);
});

test("a save that fails in the user's change opens the bot with the model of before", async () => {
  world.beforeExec = (sql) => {
    if (sql.includes("insert or replace into bot_models")) throw new Error("disk full");
  };
  assert.equal(await attempt(() => changeBot(readBot("writer"), "claude", sonnet)), "disk full");
  world.beforeExec = null;
  await follow();
  assert.deepEqual([calls("kill").length, calls("run").length, readBot("writer").status, await saved(), world.shared["bots.closings"]], [1, 1, "idle", null, {}]);
});

for (const [times, model, told] of [[1, "opus", []], [Infinity, null, ["Couldn't change the model of writer"]]]) {
  test(`a change asked by a bot whose save fails ${times} time(s) ends with the bot on`, async () => {
    await request();
    let failed = 0;
    world.beforeExec = (sql) => {
      if (sql.includes("temp table saved") && failed++ < times) throw new Error("disk full");
    };
    for (let look = 0; look < 6; look += 1) await attempt(rest);
    world.beforeExec = null;
    assert.deepEqual([calls("kill").length, calls("run").length, readBot("writer").status, (await saved())?.model ?? null, world.notified.map(({ title }) => title)], [1, 1, "idle", model, told]);
  });
}

test("a bot asks, no save works for a while, and the bot is not restarted again and again", async () => {
  await request();
  world.beforeExec = (sql) => {
    if (["temp table saved", "problem = nullif"].some((part) => sql.includes(part))) throw new Error("disk full");
  };
  for (let look = 0; look < 8; look += 1) await attempt(rest);
  world.beforeExec = null;
  for (let look = 0; look < 4; look += 1) await attempt(rest);
  assert.deepEqual([calls("kill").length, calls("run").length, readBot("writer").status, await states()], [1, 1, "idle", ["failed"]]);
});

for (const refusesMarks of [false, true]) {
  test(`a close that fails leaves nothing that opens the bot days later${refusesMarks ? ", also when the mark can't be removed" : ""}`, async () => {
    machine.refusesToStop = true;
    const kill = programs.kill;
    programs.kill = (args) => {
      machine.refusesMarks = refusesMarks;
      return kill(args);
    };
    assert.equal(await attempt(() => changeBot(readBot("writer"), "claude", sonnet)), "no such terminal");
    programs.kill = kill;
    assert.deepEqual([world.shared["bots.closings"], Object.keys(marksOf("t2")).length], [{}, refusesMarks ? 1 : 0]);
    machine.refusesToStop = false;
    ahead += 3 * 24 * 60 * minute;
    programs.kill(["kill", "t2"]);
    await reload();
    await follow();
    await rest();
    assert.deepEqual([calls("run").length, readBot("writer").status, world.notified], [0, "offline", []]);
  });
}

const closedAfter = async (label, milliseconds) => {
  await closeForRestart(label);
  machine.terminals.find(({ address }) => address === "t2").finished_ms = world.shared["bots.closings"].writer.time + milliseconds;
};
const whileWaiting = (work) => {
  world.sleep = async ([seconds]) => {
    if (seconds !== "0.2") return new Promise((resolve) => setTimeout(() => resolve({ code: 0 }), Number(seconds) * 1000));
    ahead += 1000;
    courier.followStarts(cx);
    await settle();
    return { code: 0 };
  };
  return work().finally(() => delete world.sleep);
};

test("a bot that the user closed before the mark stays closed after a cut", async () => {
  await closedAfter("herdr-bots.start=1", -3000);
  await reload();
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status, world.shared["bots.closings"], world.notified], [0, "offline", {}, []]);
});

for (const [what, milliseconds] of [["8 seconds", 8000], ["3 days", 3 * 24 * 60 * minute]]) {
  test(`a terminal that closed ${what} after the mark, with the app closed, leaves the bot off with a notice`, async () => {
    await closedAfter("herdr-bots.start=1", milliseconds);
    ahead += milliseconds + minute;
    await reload();
    await follow();
    assert.deepEqual([calls("run").length, readBot("writer").status, world.shared["bots.closings"], world.notified.map(({ title }) => title)], [0, "offline", {}, ["writer is off"]]);
  });
}

test("a change asked by a bot whose terminal closed late is kept for the next start, and the user is told", async () => {
  await request({ state: "restarting", terminal: "t2" });
  await closedAfter("herdr.model-change=1", 8000);
  ahead += minute;
  await reload();
  for (let look = 0; look < 3; look += 1) await rest();
  assert.deepEqual([calls("run").length, (await saved()).model, world.notified.map(({ title }) => title)], [0, "opus", ["writer is off"]]);
});

for (const isLive of [false, true]) {
  test(`a model chosen right after a cut waits for the restart and wins${isLive ? ", also while the old terminal still closes" : ""}`, async () => {
    await closeForRestart("herdr-bots.start=1");
    world.shared["bots.closings"].writer.choice = { agent: "claude", model: "opus", effort: "high", label: "Opus High" };
    if (isLive) {
      Object.assign(machine.terminals.find(({ address }) => address === "t2"), { state: "live", finished_ms: null });
      world.bots.writer = "idle";
      const closing = structuredClone(world.shared["bots.closings"].writer);
      setTimeout(() => {
        programs.kill(["kill", "t2"]);
        machine.terminals.find(({ address }) => address === "t2").finished_ms = closing.time + 900;
      }, 0);
    }
    await reload();
    await whileWaiting(() => changeBot(readBot("writer"), "claude", sonnet));
    assert.deepEqual([(await saved()).model, readBot("writer").status, calls("run").at(-1).slice(-2), world.shared["bots.closings"]], ["sonnet", "idle", ["--model", "sonnet"], {}]);
    assert.deepEqual(world.notified.map(({ body }) => body), ["Herdr closed before it saved Opus High. The bot keeps what it had before"]);
  });
}

test("a bot that the user closed just before the mark is not opened", async () => {
  const mark = programs.label;
  const stop = programs.kill;
  programs.label = (args) => {
    if (live("writer")) {
      stop(["kill", live("writer").address]);
      machine.terminals.find(({ address }) => address === "t2").finished_ms = Date.now() - 1000;
    }
    return mark(args);
  };
  programs.kill = () => ({ stdout: JSON.stringify(shown(machine.terminals.find(({ address }) => address === "t2"))) });
  assert.equal(await attempt(() => changeBot(readBot("writer"), "claude", sonnet)), "The terminal closed before the restart");
  Object.assign(programs, { label: mark, kill: stop });
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status, world.shared["bots.closings"]], [0, "offline", {}]);
});

test("a folder that can't be read once doesn't leave the bot off", async () => {
  await closeForRestart("herdr-bots.start=1");
  const path = process.env.PATH;
  process.env.PATH = "/bin";
  await follow(6);
  process.env.PATH = path;
  assert.equal(calls("run").length, 0);
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status], [1, "idle"]);
});

test("a change of a bot whose folder was deleted ends with one notice", async () => {
  await request();
  rmSync(folder("writer"), { recursive: true });
  for (let look = 0; look < 6; look += 1) await rest();
  assert.deepEqual([await states(), calls("kill").length, world.notified.map(({ title, body }) => [title, body])], [["failed"], 0, [["Couldn't change the model of writer", "The folder of writer is missing"]]]);
});

test("the end of a change keeps the record of another restart, and the bot opens", async () => {
  await request({ state: "starting", terminal: "t1" });
  await closeForRestart("herdr-bots.start=9");
  await rest();
  await follow();
  assert.deepEqual([await states(), calls("run").length, readBot("writer").status, world.shared["bots.closings"]], [["applied"], 1, "idle", {}]);
});

test("a copy of the app that starts in the middle of the user's change lets the first one finish", async () => {
  let isLate = true;
  world.beforeExec = async (sql) => {
    if (!isLate || !sql.includes("insert or replace into bot_models")) return;
    isLate = false;
    const copy = new RoomCourier();
    copy.init(cx);
    copy.followStarts(cx);
    await settle();
  };
  await changeBot(readBot("writer"), "claude", sonnet);
  world.beforeExec = null;
  await follow();
  assert.deepEqual([calls("run").length, calls("run")[0].slice(-2), readBot("writer").status, world.notified], [1, ["--model", "sonnet"], "idle", []]);
});

test("nothing is sent to a terminal that still closes after a reload, and a room message goes once to the new one", async () => {
  await closeForRestart("herdr-bots.start=1");
  Object.assign(machine.terminals.find(({ address }) => address === "t2"), { state: "live", finished_ms: null });
  world.bots.writer = "idle";
  await createRoom("team", ["writer", "reviewer"]);
  await postMessage("team", "", "Hi @writer", 0, ["writer"]);
  await reload();
  await advance();
  await advance(1);
  assert.deepEqual([sent().length, await canSendTo(readBot("writer"))], [0, false]);
  programs.kill(["kill", "t2"]);
  await follow();
  for (let look = 0; look < 3; look += 1) await rest();
  assert.deepEqual([calls("run").length, sent().map(([address]) => address)], [1, [live("writer").address]]);
});

test("the mark of another restart opens nothing", async () => {
  await closeForRestart("herdr-bots.start=1");
  world.shared["bots.closings"].writer.id = "2";
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status, world.shared["bots.closings"]], [0, "offline", {}]);
});

for (const [what, change] of [
  ["deleted", (path) => rmSync(path, { recursive: true })],
  ["renamed", (path) => renameSync(path, `${path}-two`)],
  ["replaced", (path) => {
    renameSync(path, `${path}-two`);
    mkdirSync(path);
  }],
]) {
  test(`a bot whose folder was ${what} during the restart is not opened, and the user is told`, async () => {
    await closeForRestart("herdr-bots.start=1");
    change(folder("writer"));
    await reload();
    await follow();
    assert.deepEqual([calls("run").length, world.shared["bots.closings"], world.notified.map(({ title }) => title)], [0, {}, ["writer is off"]]);
  });
}

test("a terminal that Herdr no longer knows leaves the bot off with a notice", async () => {
  await closeForRestart("herdr-bots.start=1");
  machine.terminals = machine.terminals.filter(({ address }) => address !== "t2");
  await follow();
  assert.deepEqual([calls("run").length, world.notified.map(({ title }) => title)], [0, ["writer is off"]]);
});

test("a bot that was opened and then closed by the user stays closed after a reload", async () => {
  await closeForRestart("herdr-bots.start=1");
  open("writer", "herdr-bots.start=1");
  programs.kill(["kill", live("writer").address]);
  await reload();
  await follow();
  assert.deepEqual([calls("run").length, readBot("writer").status], [0, "offline"]);
});

for (const [name, label, change] of [["the user's change", "herdr-bots.start=1", null], ["a change that a bot asked for", "herdr.model-change=1", "restarting"]]) {
  test(`two copies of the app open one terminal after a cut in ${name}`, async () => {
    if (change) await request({ state: change, terminal: "t2" });
    await closeForRestart(label);
    const copies = [new RoomCourier(), new RoomCourier()];
    copies.forEach((copy) => copy.init(cx));
    ahead += 6000;
    await Promise.all(copies.map(async (copy) => {
      world.shared["bots.held"] = {};
      copy.followStarts(cx);
      await copy.advance();
    }));
    await settle();
    courier = copies[0];
    await follow();
    assert.deepEqual([machine.terminals.filter(({ name: bot }) => bot === "writer").length, readBot("writer").status, world.notified], [2, "idle", []]);
  });
}

test("the card of a bot that works is not sent twice when Herdr closes during the user's change", async () => {
  await card();
  await t.startTask(1, "todo");
  for (let look = 0; look < 3; look += 1) await rest();
  assert.deepEqual([sent().length, readBot("writer").status], [1, "working"]);
  await cutWhileSaving("insert or replace into bot_models");
  await follow();
  for (let look = 0; look < 6; look += 1) await rest();
  assert.deepEqual([sent().length, readBot("writer").status, (await t.readTasks())[0].run_state], [1, "idle", "failed"]);
});

test("a bot that can't be stopped keeps its model, and the user is told once", async () => {
  machine.refusesToStop = true;
  await request();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await saved(), world.notified.map(({ title }) => title)], [1, ["failed"], null, ["Couldn't change the model of writer"]]);
});

test("a bot that asks to trust the folder needs the user, the change is done, and its tasks wait", async () => {
  machine.nextStatus = "starting";
  await card();
  await request();
  await t.startTask(1, "todo");
  await rest();
  assert.deepEqual(await states(), ["applied"]);
  followStarts(bots);
  await advance(11);
  followStarts(bots);
  assert.equal(readBot("writer").status, "blocked");
  await advance(60);
  assert.equal((await t.readTasks())[0].run_state, "waiting");
  assert.deepEqual([calls("keys").length, calls("run").length, sent().length], [0, 1, 0]);
  world.bots.writer = "idle";
  await rest();
  assert.equal((await t.readTasks())[0].run_state, "sent");
});

async function openChat(name) {
  const chat = new BotsChat();
  chat.init({ ...cx, timer: { every() {}, after() {} } }, new Questions());
  chat.outgoing[name] = [];
  return chat;
}

test("a direct message sent during the restart arrives after it, once", async () => {
  const chat = await openChat("writer");
  await request();
  await advance();
  world.beforeExec = (sql) => {
    if (!sql.includes("temp table saved")) return;
    world.beforeExec = null;
    chat.enqueue("writer", "Are you there?", null);
    chat.deliverWaiting(cx);
  };
  await advance(6);
  assert.deepEqual([sent(), chat.outgoing.writer[0].state], [[], "waiting"]);
  chat.deliverWaiting(cx);
  chat.deliverWaiting(cx);
  await settle();
  assert.deepEqual([sent(), chat.outgoing.writer[0].state], [[["t4", "Are you there?"]], "sent"]);
});

test("a direct message never goes to the terminal that closed, while the app still shows it", async () => {
  const chat = await openChat("writer");
  await request();
  await advance();
  machine.lag = 300;
  world.beforeExec = (sql) => {
    if (!sql.includes("temp table saved")) return;
    world.beforeExec = null;
    chat.enqueue("writer", "Are you there?", null);
  };
  const delivering = setInterval(() => chat.deliverWaiting(cx), 20);
  await advance(6);
  for (let turn = 0; turn < 250 && chat.outgoing.writer[0].state !== "sent"; turn += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  clearInterval(delivering);
  assert.deepEqual([sent(), chat.outgoing.writer[0].state], [[["t4", "Are you there?"]], "sent"]);
});

test("the bot is not stopped while a direct message is on its way, nor just after", async () => {
  const chat = await openChat("writer");
  await request();
  world.bots.writer = "working";
  await rest();
  world.bots.writer = "idle";
  chat.enqueue("writer", "One more thing", null);
  chat.deliverWaiting(cx);
  assert.equal(isHeld("writer"), true);
  await settle();
  world.bots.writer = "idle";
  await advance();
  await advance(3);
  assert.deepEqual([sent().length, calls("kill").length], [1, 0]);
  await advance(3);
  await advance(6);
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

test("a direct message sent while the app looks at the screen is not lost", async () => {
  const chat = await openChat("writer");
  await request();
  await advance();
  world.onHc = null;
  world.paint = () => {
    chat.enqueue("writer", "One more thing", null);
    chat.deliverWaiting(cx);
    return new Promise((resolve) => setTimeout(() => resolve(painted("")), 100));
  };
  await advance(6);
  assert.deepEqual([sent(), calls("kill").length, await states()], [[["t2", "One more thing"]], 0, ["waiting"]]);
});

test("a terminal that can't be asked when it opened is asked again, and the bot keeps running", async () => {
  let refused = 2;
  command(3);
  world.answerHc = (args) => (args[0] === "get" && refused-- > 0 ? { code: 1, stderr: "no answer" } : programs[args[0]]?.(args));
  await request();
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [0, ["waiting"]]);
  record("writer", { type: "user", timestamp: at(0), origin: { kind: "task-notification" }, message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>" } });
  await rest();
  await rest();
  assert.deepEqual([calls("kill").length, await states()], [1, ["applied"]]);
});

test("a terminal that never says when it opened holds the change without stopping the bot", async () => {
  world.answerHc = (args) => (args[0] === "get" ? { code: 1, stderr: "no answer" } : programs[args[0]]?.(args));
  await request();
  for (let look = 0; look < 14; look += 1) await advance(6);
  assert.deepEqual([calls("kill").length, await states(), world.notified.length], [0, ["waiting"], 0]);
});

for (const [what, stdout] of [["text that is not JSON", "oops"], ["nothing", ""], ["null", "null"], ["a time that is not a number", '{"created_ms":"soon"}']]) {
  test(`a terminal that answers ${what} counts as not seen`, async () => {
    world.answerHc = (args) => (args[0] === "get" ? { stdout } : programs[args[0]]?.(args));
    await request();
    for (let look = 0; look < 14; look += 1) await advance(6);
    assert.deepEqual([calls("kill").length, await states(), world.notified.length], [0, ["waiting"], 0]);
  });
}

async function profileOf(name) {
  const view = new ProfileView();
  view.init(() => {});
  view.open(name, cx);
  await settle();
  const draw = () => find(view.render(readBot(name), true, [], []), "model-history");
  return {
    view,
    has: (id) => Boolean(find(draw(), id)),
    async shown() {
      await view.models.refresh(cx);
      return texts(draw()).map((text) => text.replace(/\d\d:\d\d/, "TIME"));
    },
    async click(id) {
      press(draw(), id, cx);
      await settle();
    },
  };
}
const choices = [["", "", ""], ["opus", "high", "Opus High"], ["sonnet", "", "Sonnet"]].map(([id, level, name]) => ({ id, levels: [{ id: level, name }] }));
const applied = ["Changes of model", "Default to Opus High", "planner · TIME · It spends too much", "Undo"];

test("the profile shows the change with its author and reason, while it waits and after it", async () => {
  const profile = await profileOf("writer");
  assert.deepEqual(await profile.shown(), ["Changes of model", "None"]);
  world.bots.writer = "working";
  await request();
  assert.deepEqual(await profile.shown(), [...applied.slice(0, 3), "It waits until writer is free.", "Cancel"]);
  await pauseAll();
  assert.equal((await profile.shown())[3], "Everything is paused, so it waits until you continue.");
  await continueAll();
  world.bots.writer = "idle";
  await rest();
  assert.deepEqual(await profile.shown(), applied);
});

test("Cancel ends the change that waits, and says when it is too late", async () => {
  const profile = await profileOf("writer");
  await request();
  await profile.shown();
  await profile.click("cancel-model-change");
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await profile.shown()], [0, ["dropped"], ["Changes of model", "None"]]);
  await request();
  await profile.shown();
  await query`update model_changes set state = 'restarting' where state = 'waiting'`;
  await profile.click("cancel-model-change");
  assert.deepEqual([await states(), profile.has("cancel-model-change"), (await profile.shown()).slice(3)], [["dropped", "restarting"], false, ["writer is restarting with it.", "It was too late to cancel this change."]]);
});

test("Undo goes back with one click, after a busy bot ends its task, and can be undone too", async () => {
  await saveModels("claude", choices);
  await request();
  await rest();
  world.bots.writer = "working";
  const profile = await profileOf("writer");
  await profile.click("undo-model-change");
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await saved()], [1, ["applied", "waiting"], { model: "opus", effort: "high" }]);
  assert.deepEqual((await profile.shown()).slice(1, 5), ["Opus High to Default", "You · TIME · Undo", "It waits until writer is free.", "Cancel"]);
  assert.equal(profile.has("undo-model-change"), false);
  world.bots.writer = "idle";
  await rest();
  assert.deepEqual([calls("kill").length, await states(), await saved()], [2, ["applied", "applied"], { model: "", effort: "" }]);
  assert.deepEqual(calls("run").at(-1).slice(-2), ["claude", "--continue"]);
  await profile.shown();
  await profile.click("undo-model-change");
  await rest();
  assert.deepEqual([calls("kill").length, await saved()], [3, { model: "opus", effort: "high" }]);
});

test("a double click on Undo doesn't cancel it", async () => {
  await request();
  await rest();
  const profile = await profileOf("writer");
  await profile.click("undo-model-change");
  await profile.click("cancel-model-change");
  assert.deepEqual(await states(), ["applied", "waiting"]);
  ahead += 1000;
  await profile.click("cancel-model-change");
  assert.deepEqual(await states(), ["applied", "dropped"]);
});

test("the profile says from what to what also while the bot starts with the new model", async () => {
  await request();
  const profile = await profileOf("writer");
  await query`update model_changes set state = 'starting', previous_label = ''`;
  await query`insert into bot_models (bot, agent, model, effort, label) values ('writer', 'claude', 'opus', 'high', 'Opus High')`;
  await loadChoices();
  assert.deepEqual((await profile.shown()).slice(1), ["Default to Opus High", "planner · TIME · It spends too much", "writer is restarting with it."]);
});

test("a change that ends after a newer choice of the user doesn't hide its Undo", async () => {
  await request({ state: "starting" });
  await changeBot(readBot("writer"), "claude", { model: "sonnet", effort: "", label: "Sonnet" });
  await query`update model_changes set state = 'applied', ended_at = '2999-01-01T00:00:00.000Z' where state = 'starting'`;
  const profile = await profileOf("writer");
  assert.deepEqual((await profile.shown()).slice(1, 4), ["Default to Sonnet", "You · TIME", "Undo"]);
});

test("Undo of a bot that is off starts nothing", async () => {
  await request();
  await rest();
  machine.terminals.forEach((terminal) => Object.assign(terminal, { state: "finished" }));
  Object.assign(world.bots, { writer: "offline" });
  world.addresses.writer = null;
  const runs = calls("run").length;
  const profile = await profileOf("writer");
  await profile.click("undo-model-change");
  await rest();
  assert.deepEqual([calls("run").length, await states(), await saved()], [runs, ["applied", "applied"], { model: "", effort: "" }]);
});

test("Undo of an older change is refused, even when its model is the current one again", async () => {
  const change = async (more) => {
    await request(more);
    await rest();
    await rest();
  };
  await change();
  await change({ model: "sonnet", effort: "", label: "Sonnet" });
  await change();
  const [first, , last] = await query`select * from model_changes order by id`;
  assert.equal(await undoChange(first), "The model changed again, so there is nothing to undo here.");
  assert.deepEqual(await states(), ["applied", "applied", "applied"]);
  assert.equal(await undoChange(last), null);
  await rest();
  await rest();
  assert.deepEqual(await saved(), { model: "sonnet", effort: "" });
});

test("Undo drops a request of a bot that arrived before the click", async () => {
  await request();
  await rest();
  const profile = await profileOf("writer");
  await request({ model: "sonnet", effort: "", label: "Sonnet" });
  await profile.click("undo-model-change");
  assert.deepEqual(await states(), ["applied", "dropped", "waiting"]);
  await rest();
  assert.deepEqual(await saved(), { model: "", effort: "" });
});

test("Undo changes nothing when the model changed again or is no longer offered", async () => {
  await request();
  await rest();
  const profile = await profileOf("writer");
  await saveModels("claude", choices.slice(1));
  await request({ model: "sonnet", effort: "", label: "Sonnet" });
  await profile.click("undo-model-change");
  assert.deepEqual([await states(), (await profile.shown()).at(-1)], [["applied", "waiting"], "Claude Code no longer offers Default. Choose another model."]);
  const [first] = await query`select * from model_changes order by id limit 1`;
  await rest();
  assert.equal(await undoChange(first), "The model changed again, so there is nothing to undo here.");
  assert.deepEqual(await states(), ["applied", "applied"]);
});

test("the choice of the user drops the change that waits, and the profile shows who chose", async () => {
  await request();
  const profile = await profileOf("writer");
  await changeBot(readBot("writer"), "claude", { model: "sonnet", effort: "", label: "Sonnet" });
  assert.deepEqual([await states(), await profile.shown()], [["dropped", "applied"], ["Changes of model", "Default to Sonnet", "You · TIME", "Undo"]]);
});

test("the profile starts with five changes, names another agent and offers no Undo in Droid", async () => {
  for (let index = 0; index < 7; index += 1) await query`insert into model_changes (bot, agent, author_kind, reason, previous_model, previous_effort, previous_label, model, effort, label, state, ended_at) values ('writer', 'droid', 'user', '', '', '', '', 'x', '', ${`X${index}`}, 'applied', ${`2026-01-0${index + 1}`})`;
  await query`insert into bot_models (bot, agent, model, effort, label) values ('writer', 'droid', 'x', '', 'X6')`;
  await loadChoices();
  const profile = await profileOf("writer");
  const titles = async () => (await profile.shown()).filter((text) => text.includes(" to "));
  assert.deepEqual([(await titles()).length, (await titles())[0]], [5, "Droid · Default to X6"]);
  await profile.click("more-model-changes");
  assert.equal((await titles()).length, 7);
  world.shared["bots.agents"] = { ...world.shared["bots.agents"], writer: "droid" };
  assert.deepEqual([(await titles())[0], profile.has("undo-model-change")], ["Default to X6", false]);
});

test("changes that can't be read or saved are said in the profile", async () => {
  await request();
  const profile = await profileOf("writer");
  await query`create trigger refused before update on model_changes begin select raise(abort, 'no space'); end`;
  await profile.click("cancel-model-change");
  assert.match((await profile.shown()).at(-1), /no space/);
  await query`alter table model_changes rename column problem to trouble`;
  const unread = await profileOf("writer");
  assert.match((await unread.shown()).at(-1), /^Couldn't read the changes of model: .*problem/);
});

test("two turns that end at the same moment are still two", async () => {
  const now = Date.now();
  Date.now = () => now;
  const late = hold("writer");
  world.shared["bots.held"] = {};
  const current = hold("writer");
  release(late);
  assert.equal(isHeld("writer"), true);
  release(current);
  assert.equal(isHeld("writer"), false);
});

test("a work that ends late doesn't free the bot that another one holds", async () => {
  const late = hold("writer");
  ahead += 301000;
  const current = hold("writer");
  release(late, 5000);
  assert.equal(isHeld("writer"), true);
  release(current);
  assert.equal(isHeld("writer"), false);
});

test("a terminal that just closed is not taken for the new one", async () => {
  let failed = 0;
  let closed;
  world.answerHc = (args) => {
    if (args[0] === "kill") closed = { ...live("writer") };
    if (args[0] === "run" && !failed++) return { code: 1, stderr: "temporary" };
    const answer = programs[args[0]]?.(args);
    if (args[0] !== "ls" || failed !== 1 || !closed) return answer;
    return { stdout: JSON.stringify({ terminals: [listed(closed)] }) };
  };
  await request();
  await rest();
  assert.deepEqual([calls("run").length, live("writer")?.address, await states()], [2, "t4", ["applied"]]);
});

test("a window that closed in the middle of its work doesn't hold the bot for ever", async () => {
  await programs.kill(["kill", "t2"]);
  world.shared["bots.held"] = { writer: { id: "another", until: Date.now() + 10000 } };
  assert.equal(hold("writer"), null);
  ahead += 11000;
  await startBot(readBot("writer"));
  assert.deepEqual([calls("run").length, isHeld("writer")], [1, false]);
});

test("a long work keeps the bot held until it ends", async () => {
  const turn = hold("writer");
  ahead += 9000;
  await new Promise((resolve) => setTimeout(resolve, 2300));
  ahead += 9000;
  assert.equal(isHeld("writer"), true);
  release(turn);
  assert.equal(isHeld("writer"), false);
});

test("a message that couldn't be sent leaves the bot free", async () => {
  const chat = await openChat("writer");
  world.failedHc = "send";
  chat.enqueue("writer", "Hi", null);
  chat.deliverWaiting(cx);
  await settle();
  world.failedHc = null;
  assert.equal(isHeld("writer"), false);
  await loadChoices();
});
