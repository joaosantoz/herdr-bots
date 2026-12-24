import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
import { keepConversation } from "./support/conversations.mjs";
const { world } = await import("herdr");
const { div, find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { Alerts } = await import(base + "alerts.js");
const { actionsFor, epicsInOrder, noteFor } = await import(base + "board.js");
const { BotOpener } = await import(base + "bot-opener.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomCourier } = await import(base + "courier.js");
const { query } = await import(base + "database.js");
const { epicOverview } = await import(base + "epic-overview.js");
const { isRecognized } = await import(base + "known-folders.js");
const { ModelHistory } = await import(base + "model-history.js");
const { conversationFor, roomFor } = await import(base + "phone-views.js");
const { requestStatus } = await import(base + "requests.js");
const { shownState } = await import(base + "direct-messages.js");
const { createRoom, postMessage, readDeliveries } = await import(base + "rooms.js");
const { RoomChat } = await import(base + "room.js");
const { noticeFor } = await import(base + "start-notices.js");
const { promptFor } = await import(base + "task-courier.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const tasks = await import(base + "tasks.js");
const { readBot } = await import(base + "team.js");
const { canSendTo } = await import(base + "unsent-text.js");
const { wayToContinue } = await import(base + "waits.js");

const realNow = Date.now;
const edge = "─".repeat(60);
const transcripts = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (type, text, time = Date.now()) => appendFileSync(`${transcripts()}/s.jsonl`, `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date(time).toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`);
const sent = () => world.hc.filter(([name]) => name === "send");
const noteOfCard = async () => noteFor((await tasks.readTasks())[0], readBot("writer"));
const phoneLabel = async () => roomFor([], await readDeliveries("team"), []).activity[0].text;
const roomLabel = () => texts(new RoomChat().activity(readBot("writer"))).at(-1);
const menu = () => ({ stdout: "Select model" });
let ahead;
let courier;

async function advance(seconds = 0) {
  ahead += seconds * 1000;
  await courier.advance();
}

async function startCard() {
  await tasks.createTask({ title: "Count", details: "", bot: "writer" });
  await tasks.startTask(1, "todo");
}

async function callWriter() {
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
}

async function shownChange() {
  await query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', '', 'opus', 'high', 'Opus High', 'waiting')`;
  const [change] = await query`select * from model_changes`;
  const history = new ModelHistory();
  history.init();
  return () => texts(history.waiting(change, readBot("writer"))).join(" | ");
}

beforeEach(async () => {
  await prepare();
  mkdirSync(transcripts(), { recursive: true });
  ahead = 0;
  const begin = realNow();
  Date.now = () => begin + ahead;
  world.diskOf = null;
  world.knownAgents = [{ key: "claude", installed: true, run: ["claude"] }];
  courier = new RoomCourier();
  courier.init(cx);
});

afterEach(async () => {
  await settle();
  Date.now = realNow;
  Object.assign(world, { paint: null, answerHc: null, beforeExec: null, diskOf: null, knownAgents: [], osascript: null, window: null });
});
after(cleanUp);

test("with the question of the same bot open, the change of model says that it waits for the answer", async () => {
  const shown = await shownChange();
  world.shared["bots.unknown"] = { writer: Date.now() };
  assert.match(shown(), /It waits for you to say if writer is the same bot/);
  assert.doesNotMatch(shown(), /is free/);
});

test("with the question of the same bot open, the room on the Mac says why, as the phone does", async () => {
  await callWriter();
  world.shared["bots.unknown"] = { writer: Date.now() };
  assert.equal(roomLabel(), "writer · Waiting for you to say if it is the same bot");
  assert.equal(await phoneLabel(), "Say on the Mac if writer is the same bot");
});

const failures = {
  folder: { fail: () => (world.diskOf = "die"), end: () => (world.diskOf = null), reason: /can't check (the|its) folder.*tries again by itself/ },
  database: {
    fail: () => (world.beforeExec = (sql) => {
      if (sql.includes("from bot_folders")) throw new Error("locked");
    }),
    end: () => (world.beforeExec = null),
    reason: /can't read the app's database.*tries again by itself/,
  },
};

for (const [what, { fail, end, reason }] of Object.entries(failures)) {
  test(`when the app can't check the ${what}, a room message says so on the Mac and on the phone, and goes when it can`, async () => {
    await callWriter();
    fail();
    await advance();
    assert.deepEqual(sent(), []);
    assert.match(roomLabel(), reason);
    assert.match(await phoneLabel(), reason);
    end();
    await advance(1);
    assert.equal(sent().length, 1);
    assert.doesNotMatch(roomLabel(), reason);
  });

  test(`when the app can't check the ${what}, a card and a direct message say so`, async () => {
    await keepConversation();
    await startCard();
    fail();
    await advance();
    assert.match(await noteOfCard(), reason);
    const message = { id: 1, bot: "writer", state: "waiting", text: "Hello" };
    const chat = new BotsChat();
    chat.init(cx, null);
    chat.outgoing.writer = [message];
    assert.match(texts(chat.pending(readBot("writer"), message)).join(" | "), reason);
    assert.match(requestStatus("writer", shownState("writer", [message], message), "idle"), reason);
    assert.equal(conversationFor([], [message]).outgoing[0].wait, what);
    ahead += 9000;
    assert.doesNotMatch(await noteOfCard(), reason);
  });
}

test("a card that waits to turn its bot on says that the app can't check the folder", async () => {
  await startCard();
  world.bots.writer = "offline";
  const [task] = await tasks.readTasks();
  const opened = { ...task, starter: "planner", started_by: "planner", is_from_bot: 1 };
  world.diskOf = "die";
  await isRecognized("writer");
  assert.match(noteFor(opened, readBot("writer")), failures.folder.reason);
});

test("a restart that waits because the app can't check the folder says so", async () => {
  const shown = await shownChange();
  world.answerHc = (args) => (args[0] === "get" ? { stdout: JSON.stringify({ created_ms: 1 }) } : null);
  await advance();
  world.diskOf = "die";
  await advance(6);
  assert.match(shown(), failures.folder.reason);
  assert.equal(world.hc.filter(([name]) => name === "kill").length, 0);
});

test("a card that no longer needs a new conversation offers a button that works", async () => {
  write("user", "Old", Date.now() - 7200000);
  world.answerHc = (args) => (args[0] === "get" ? { stdout: JSON.stringify({ created_ms: 1 }) } : null);
  world.paint = menu;
  await startCard();
  for (let look = 0; look < 4; look += 1) await advance(6);
  assert.equal(wayToContinue("writer").label, "Restart and lose any text");
  write("user", "I am here");
  for (let look = 0; look < 4; look += 1) await advance(6);
  const way = actionsFor((await tasks.readTasks())[0], readBot("writer")).find(({ id }) => id === "continue-anyway");
  assert.equal(way.label, "Continue anyway");
  way.press();
  await advance(1);
  assert.equal(sent().length, 1);
});

async function told(looks) {
  const notices = [];
  const pending = [];
  world.window = { visible: false };
  world.osascript = async (args) => {
    notices.push(args.at(-1));
    return { code: 0 };
  };
  world.paint = menu;
  const alerts = new Alerts({ follow() {}, loaded: true, items: () => [], finished: [] });
  alerts.startedAt = Date.now() - 1;
  for (let second = 0; second <= 75; second += 1) {
    if (looks(second)) await canSendTo(readBot("writer"));
    alerts.follow({ spawn: (work) => pending.push(work()) });
    ahead += 1000;
  }
  await Promise.all(pending);
  return notices;
}

test("a wait that ended before a minute isn't told, and one that goes on is told once", async () => {
  assert.deepEqual(await told((second) => second % 5 === 0 && second < 60), []);
  world.shared["bots.texts"] = {};
  assert.deepEqual(await told((second) => second % 5 === 0), ["writer waits: the text box in its terminal isn't visible"]);
});

async function failedStart(reason) {
  await startCard();
  world.bots.writer = "offline";
  world.answerHc = (args) => (args[0] === "run" ? { code: 1, stderr: reason } : null);
  const [run] = await query`select id, bot from task_runs`;
  await new BotOpener().open(run, readBot("writer"));
  world.props = { botsRoot: "~/botz", overlay: "o", task: 1 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  return { shown: texts(find(dialog.render(cx), "task-reason")).join(""), saved: await noteOfCard() };
}

test("a bot that can't start keeps a reason of 2,000 characters whole, on the card and in its window", async () => {
  const reason = `${"word ".repeat(399)}last!`;
  assert.equal(reason.length, 2000);
  const { shown, saved } = await failedStart(reason);
  assert.equal(saved, `Couldn't start writer. ${reason}`);
  assert.equal(shown, saved);
});

test("a huge reason is cut, and says so", async () => {
  const { saved } = await failedStart("x".repeat(50000));
  assert.ok(saved.length < 11000);
  assert.match(saved, /x…\n\(The rest of this reason was left out\.\)$/);
});

test("other bots and the lists receive only a part of a huge reason", async () => {
  const problem = `Couldn't start writer. ${"x".repeat(9000)}`;
  const news = [{ card: 1, title: "Count", worker: "writer", bot: "writer", reason: "attention", problem }];
  assert.ok(noticeFor(news).length < 3000);
  assert.match(noticeFor(news), /x…\n/);
  const run = { id: 2, bot: "writer", task: 1 };
  const request = { card: 1, title: "Count", details: "", written_by: {}, last_problem: problem };
  assert.ok(promptFor(run, request, [], null).length < 9000);
  const epic = { id: 1, bot: "writer", is_epic: 1, state: "doing", run_state: "failed", failed_attempts: 1, problem, title: "Big", waits_for: [] };
  assert.ok(epicsInOrder([epic])[0].note.length <= 301);
  const drawn = epicOverview({ epic, texts: {}, tasks: [{ ...epic, id: 2, is_epic: 0, parent_id: 1, parent: "Big" }], buttons: [], subagents: [] });
  assert.ok(texts(find(drawn, "part-2")).join("").length < 400);
});

test("an epic scrolls a huge reason, and keeps its buttons outside of it", () => {
  const problem = `Couldn't start writer. ${"x".repeat(9000)}`;
  const epic = { id: 1, bot: "writer", is_epic: 1, state: "doing", run_state: "failed", failed_attempts: 1, problem, title: "Big", waits_for: [] };
  const drawn = epicOverview({ epic, texts: {}, tasks: [], buttons: [div().id("try-again").child("Try again")], subagents: [] });
  const reason = find(drawn, "epic-reason");
  assert.ok(texts(reason).join("").includes(problem));
  const styles = Object.fromEntries(reason.node.calls);
  assert.deepEqual(styles.max_h, [120]);
  assert.ok(styles.overflow_y_scroll);
  assert.ok(find(drawn, "try-again"));
  assert.ok(!find(reason, "try-again"));
});
