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
  await query`insert into task_runs (task, bot, state, comment, reply, ended_at) values (${String(id)}, ${name}, ${state}, '', ${reply ?? ""}, ${at(minute)})`;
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

const reopened = async () => {
  await open();
  return order();
};

test("a write that is shown is not said to be the user's", async () => {
  await inRoom("caio", 5);
  await list.load(cx);
  assert.equal(bot("caio").last.written, true);
});

test("a cancelled message leaves the one sent before it", async () => {
  await toBot("caio", "ana", 5);
  await toBot("caio", "ana", 6, "waiting");
  await list.load(cx);
  await query`update bot_messages set state = 'cancelled' where state = 'waiting'`;
  await list.load(cx);
  assert.equal(order()[0], "caio");
});

test("the newest answer counts, not the newest run, and a delegated run isn't read for ever", async () => {
  await inTask("caio", 9, { reply: "late" });
  await inTask("caio", 1, { reply: "early" });
  await inTask("caio", 1, { reply: "split", state: "delegated" });
  await list.load(cx);
  assert.equal(lineOf("caio"), "task Draft: late");
  assert.equal(list.writes.sources[1].rows.length, 1);
});

test("the list draws again in the new order when only the time that moves a bot changes", async () => {
  say("ana", "user", 10, "one more thing");
  await list.load(cx);
  const shown = () => list.groups.follow(list.names.map((name) => ({ name, ...bot(name) })).sort(compareConversations), false)[0].keys;
  assert.equal(shown()[0], "ana");
  await inRoom("caio", 5);
  await list.load(cx);
  assert.equal(shown()[0], "caio");
});

test("an answer older than the lines that are read still orders the bot when the app opens", async () => {
  say("bia", "user", 4, "go");
  say("bia", "assistant", 5, "done long ago");
  for (let line = 0; line < 80; line += 1) say("bia", "user", 6, "and this");
  await open();
  for (let look = 0; look < 500 && order()[0] !== "bia"; look += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(order()[0], "bia");
});

test("a deleted room takes its line along, also after the app opens again", async () => {
  await inRoom("caio", 5);
  await query`insert into room_messages (room, sender, text, depth, created_at) values ('other', 'bia', 'later', '0', ${at(6)})`;
  await list.load(cx);
  await query`delete from room_messages where room = 'launch'`;
  await list.load(cx);
  assert.deepEqual(order(), ["bia", "ana", "caio"]);
  assert.deepEqual(await reopened(), ["bia", "ana", "caio"]);
});

test("the list draws again when the time that moves a bot changes and its line doesn't", async () => {
  say("caio", "user", 10, "one more thing");
  await list.load(cx);
  const first = () => list.groups.follow(list.names.toSorted().map((name) => ({ name, ...bot(name) })), false)[0].keys[0];
  assert.equal(first(), "ana");
  await inRoom("caio", 5);
  await list.load(cx);
  assert.equal(bot("caio").last.text, "one more thing");
  assert.equal(first(), "caio");
});

test("a message that takes the number of the last one that was read is read", async () => {
  await inRoom("caio", 5);
  await inRoom("", 6);
  await list.load(cx);
  await query`delete from room_messages where sender = ''`;
  await inRoom("bia", 7);
  await list.load(cx);
  assert.equal(order()[0], "bia");
});

test("when the room of the line of a bot is deleted, its line is the one of before", async () => {
  await inRoom("caio", 5);
  await query`insert into room_messages (room, sender, text, depth, created_at) values ('other', 'caio', 'later', '0', ${at(6)})`;
  await query`insert into room_messages (room, sender, text, depth, created_at) values ('launch', '', 'thanks', '0', ${at(7)})`;
  await list.load(cx);
  assert.equal(lineOf("caio"), "room other: later");
  await query`delete from room_messages where room = 'other'`;
  await list.load(cx);
  assert.equal(lineOf("caio"), "room launch: done");
});
