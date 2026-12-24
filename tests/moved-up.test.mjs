import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { query } = await import("../mods/bots/database.js");
const { BotsList } = await import("../mods/bots/list.js");
const { compareConversations, isUnread } = await import("../mods/bots/conversations.js");

const root = () => `${world.home}/botz`;
const cx = { notify() {}, spawn() {}, timer: { every() {} }, sleep: async () => {} };
const transcript = (name) => `${world.home}/.claude/projects/${`${root()}/${name}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
let records = 0;
let list;

function say(name, type, minute, text) {
  records += 1;
  const content = type === "assistant" ? [{ type: "text", text }] : text;
  mkdirSync(transcript(name), { recursive: true });
  appendFileSync(`${transcript(name)}/s.jsonl`, `${JSON.stringify({ type, uuid: `record-${records}`, timestamp: at(minute), message: { content, stop_reason: "end_turn" } })}\n`);
}

async function open() {
  list = new BotsList();
  list.init(cx);
  await list.load(cx);
}

const bot = (name) => list.bot(name);
const order = () => list.names.map(bot).sort(compareConversations).map(({ name }) => name);
const lineOf = (name) => bot(name).last.text;

const inRoom = (sender, minute, text = "done") => query`insert into room_messages (room, sender, text, depth, created_at) values ('launch', ${sender}, ${text}, '0', ${at(minute)})`;
const toBot = (sender, receiver, minute, state = "sent") => query`insert into bot_messages (sender, receiver, text, state, created_at) values (${sender}, ${receiver}, 'take it', ${state}, ${at(minute)})`;
async function inTask(name, minute, { reply, state = "answered" }) {
  const [{ id }] = await query`insert into tasks (title, details, bot, state) values ('Draft', '', ${name}, 'done') returning id`;
  await query`insert into task_runs (task, bot, state, comment, reply, ended_at) values (${String(id)}, ${name}, ${state}, '', nullif(${reply ?? ""}, ''), ${at(minute)})`;
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  ["ana", "bia", "caio"].forEach((name) => mkdirSync(`${root()}/${name}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude", caio: "claude" } }, bots: {}, hc: [], notified: [], watchFolder: null, beforeExec: null, props: { botsRoot: "~/botz" } });
  await query`insert into rooms (name) values ('launch')`;
  say("ana", "assistant", 2, "hello from ana");
  say("bia", "assistant", 1, "hello from bia");
  await open();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const [what, write, line] of [
  ["answers in a room", () => inRoom("caio", 5), "room launch: done"],
  ["replies in a task", () => inTask("caio", 5, { reply: "written" }), "task Draft: written"],
  ["sends a message to another bot", () => toBot("caio", "ana", 5), "to ana: take it"],
]) {
  test(`the last bot goes to the top when it ${what}, and stays there when the app opens again`, async () => {
    assert.deepEqual(order(), ["ana", "bia", "caio"]);
    await write();
    await list.load(cx);
    assert.deepEqual(order(), ["caio", "ana", "bia"]);
    assert.equal(lineOf("caio"), line);
    assert.ok(!isUnread({ name: "caio", ...bot("caio") }, { caio: 0 }));
    await open();
    assert.deepEqual(order(), ["caio", "ana", "bia"]);
  });
}

test("writing to a bot moves it only when it answers", async () => {
  say("bia", "user", 6, "are you there?");
  await list.load(cx);
  assert.deepEqual(order(), ["ana", "bia", "caio"]);
  assert.equal(lineOf("bia"), "are you there?");
  say("bia", "assistant", 7, "yes");
  await list.load(cx);
  assert.deepEqual(order(), ["bia", "ana", "caio"]);
});

test("a pinned bot stays above the one that wrote last", async () => {
  world.shared["bots.pinned"] = ["bia"];
  await inRoom("caio", 5);
  await list.load(cx);
  assert.deepEqual(order(), ["bia", "caio", "ana"]);
});

test("what a bot receives, a cancelled message, a run without a reply and an older bot of the name don't move it", async () => {
  await toBot("ana", "caio", 3);
  await toBot("caio", "ana", 8, "cancelled");
  await inTask("caio", 9, { state: "failed" });
  await inRoom("", 10);
  writeFileSync(`${root()}/caio/.herdr-bot.json`, JSON.stringify({ id: "new", created_at: at(20) }));
  await inRoom("caio", 11);
  await list.load(cx);
  assert.deepEqual(order(), ["ana", "bia", "caio"]);
});

test("a message that waited and was cancelled stops counting, and a run that answers later counts", async () => {
  await toBot("caio", "ana", 5, "waiting");
  await inTask("bia", 4, { state: "sent" });
  await list.load(cx);
  assert.deepEqual(order(), ["caio", "ana", "bia"]);
  await query`update bot_messages set state = 'cancelled'`;
  await list.load(cx);
  assert.deepEqual(order(), ["ana", "bia", "caio"]);
  await query`update task_runs set state = 'answered', reply = 'late', ended_at = ${at(6)}`;
  await list.load(cx);
  assert.deepEqual(order(), ["bia", "ana", "caio"]);
});

test("a message after a deleted room counts, though it takes the number of an older one", async () => {
  await inRoom("caio", 5);
  await list.load(cx);
  await query`delete from room_messages`;
  await inRoom("bia", 7);
  await list.load(cx);
  assert.equal(order()[0], "bia");
});

test("a reading that fails keeps the order that there was", async () => {
  await inRoom("caio", 5);
  await list.load(cx);
  world.beforeExec = (sql) => {
    if (String(sql).includes("from room_messages")) throw new Error("database is locked");
  };
  assert.equal((await list.writes.read(list.names)).caio.text, "done");
});
