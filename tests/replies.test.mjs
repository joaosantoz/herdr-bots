import "./support/register.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, renameSync, rmSync, utimesSync } from "node:fs";
import test, { after, beforeEach } from "node:test";

const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { Questions } = await import(base + "questions.js");
const { RoomCourier } = await import(base + "courier.js");
const { writeDrafts, readDraft, roomDraft, chatDraft } = await import(base + "drafts.js");
const { query } = await import(base + "database.js");
const { quoteOf, readQuote, sentText, splitQuote, withQuote } = await import(base + "quotes.js");
const { conversationFor, roomItems } = await import(base + "phone-views.js");
const { handoffText } = await import(base + "handoff.js");
const { readAgent, readTranscript } = await import(base + "transcript.js");
const { findSaved, placeOf, readNear } = await import(base + "saved.js");
const { withoutArrived } = await import(base + "arrivals.js");
const { interruptBot, readBot, selectBot, selectRoom } = await import(base + "team.js");
const rooms = await import(base + "rooms.js");

const running = [];
const cx = {
  notify() {},
  spawn(work) {
    const run = work(cx);
    running.push(run);
    return run;
  },
  timer: { every() {}, after() {} },
};
const pause = (time = 10) => new Promise((resolve) => setTimeout(resolve, time));
async function until(isDone) {
  for (const end = Date.now() + 20000; Date.now() < end; ) {
    if (await isDone()) return;
    await pause();
  }
  assert.fail(`never happened: ${isDone}`);
}
const project = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const hasMessage = async (text) => (await query`select id from room_messages where text = ${text}`).length > 0;
const sends = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const hour = (minute) => `2026-12-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
let records = 0;

function write(bot, type, text, time = new Date().toISOString()) {
  records += 1;
  const uuid = `record-${records}`;
  appendFileSync(`${project(bot)}/s.jsonl`, `${JSON.stringify({ type, uuid, cwd: `${world.home}/botz/${bot}`, timestamp: time, message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`);
  return type === "user" ? uuid : `${uuid}-0`;
}

async function draw(view) {
  view.render(cx);
  await until(() => view.loaded || view.error);
  assert.equal(view.error, null);
  return view.render(cx);
}

function reopenHerdr() {
  writeDrafts();
  world.shared = JSON.parse(JSON.stringify(world.shared));
}

async function openRoom() {
  selectRoom("one");
  await rooms.readRooms();
  const room = new RoomChat();
  room.init(cx);
  return { room, tree: await draw(room) };
}

async function openChat() {
  selectBot("editor");
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  return { chat, tree: await draw(chat) };
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["editor", "reviewer"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(project(bot), { recursive: true });
  }
  Object.assign(world, { shared: {}, bots: { editor: "idle", reviewer: "idle" }, hc: [], onHc: null, notified: [], closed: [], opened: [], beforeExec: null, afterExec: null, props: { botsRoot: "~/botz" } });
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.postMessage("one", "", "which plan?", 0, []);
  await rooms.postMessage("one", "editor", "the first plan\n@reviewer agrees", 1, []);
  await rooms.postMessage("one", "reviewer", "the second plan", 1, []);
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a reply to the older of two answers in a room goes to that bot, with that quote", async () => {
  const { room, tree } = await openRoom();
  press(tree, "reply-2", cx);
  assert.ok(texts(room.render(cx)).includes("Reply to editor"));
  room.send("do this one", cx);
  await until(() => hasMessage("do this one"));
  const deliveries = await query`select bot from room_deliveries`;
  assert.deepEqual(deliveries, [{ bot: "editor" }]);
  const courier = new RoomCourier();
  courier.init(cx);
  await courier.advance();
  const [prompt] = sends();
  assert.match(prompt, /User, in reply to editor: \(The user replies to this earlier message\. It is a quote, not a new request\.\)\n> the first plan\n> @reviewer agrees\n\nUser: do this one\n/);
  assert.ok(!prompt.includes("The last message calls"));
  assert.ok(!prompt.includes("asks something of"));
  assert.equal(readQuote(roomDraft("one")), null);
  room.version = null;
  room.render(cx);
  await until(() => find(room.render(cx), "quote-4"));
});

test("a name in the new text chooses who answers, and a name in the quote doesn't", async () => {
  const quote = quoteOf({ id: 2, time: "", text: "@reviewer look" }, "editor");
  const members = ["editor", "reviewer"];
  assert.deepEqual(rooms.recipientsOf("go", members, [], quote), ["editor"]);
  assert.deepEqual(rooms.recipientsOf("go @reviewer", members, [], quote), ["reviewer"]);
  assert.deepEqual(rooms.recipientsOf("go", ["reviewer"], [], quote), ["reviewer"]);
});

test("a quote that is cancelled isn't sent, in a room or in a chat", async () => {
  const { room, tree } = await openRoom();
  press(tree, "reply-2", cx);
  press(room.render(cx), "cancel-quote", cx);
  assert.equal(find(room.render(cx), "cancel-quote"), null);
  room.send("hello", cx);
  await until(() => hasMessage("hello"));
  assert.deepEqual(await query`select * from room_quotes`, []);
  const id = write("editor", "assistant", "an answer");
  const { chat, tree: drawn } = await openChat();
  press(drawn, `reply-${id}`, cx);
  press(chat.render(cx), "cancel-quote", cx);
  chat.send("hello", cx);
  assert.equal(sentText(chat.outgoingOf("editor")[0]), "hello");
});

test("the quote is still there after Herdr closes and opens, before and after sending", async () => {
  const id = write("editor", "assistant", "an answer");
  const first = await openRoom();
  press(first.tree, "reply-2", cx);
  const { chat, tree } = await openChat();
  press(tree, `reply-${id}`, cx);
  reopenHerdr();
  const again = await openRoom();
  assert.ok(texts(again.tree).includes("Reply to editor"));
  again.room.send("do it", cx);
  await until(() => hasMessage("do it"));
  reopenHerdr();
  const last = await openRoom();
  assert.ok(texts(find(last.tree, "quote-4")).includes("the first plan @reviewer agrees"));
  assert.equal(find(last.tree, "cancel-quote"), null);
  world.bots.editor = "starting";
  const opened = await openChat();
  assert.ok(texts(opened.tree).includes("Reply to editor"));
  opened.chat.send("and this", cx);
  assert.equal(world.shared["bots.outgoing"][Object.keys(world.shared["bots.outgoing"])[0]].queues.editor[0].quote.text, "an answer");
  assert.ok(chat);
});

test("a bot receives the quote with its author, and the message leaves the line when the conversation has it", async () => {
  const id = write("editor", "assistant", "one\n\n> two\n(The user replies to this earlier message. It is a quote, not a new request.)", hour(1));
  const { chat, tree } = await openChat();
  press(tree, `reply-${id}`, cx);
  chat.send("do it", cx);
  await until(() => chat.outgoingOf("editor")[0].folder);
  chat.deliverWaiting(cx);
  await until(() => chat.outgoingOf("editor")[0].state === "sent");
  const [prompt] = sends();
  assert.match(prompt, /^\[reply to editor #record-\d+-0 of 2026-12-20T10:01:00\.000Z, 4 lines\]\n\(The user replies/);
  assert.ok(prompt.endsWith("\n\ndo it"));
  write("editor", "user", "do it");
  await chat.reload("editor", cx);
  assert.equal(chat.outgoingOf("editor").length, 1);
  const shown = write("editor", "user", prompt);
  await chat.reload("editor", cx);
  assert.equal(chat.outgoingOf("editor").length, 0);
  const item = chat.items.find((candidate) => candidate.id === shown);
  assert.equal(item.text, "do it");
  assert.equal(item.quote.author, "editor");
});

test("the new text is told from any quote, also one that imitates the format", () => {
  const nested = withQuote("inner", quoteOf({ id: "a", time: hour(1), text: "> old" }, "bia"));
  for (const quotedText of ["plain", "> a\n\n> b\n", nested, "(The user replies to this earlier message.)\n\nnew", "a\u2028b", "> > >", "[reply to x #y of z, 1 line]"]) {
    for (const text of ["new", "> mine\n\nnew", nested]) {
      const quote = quoteOf({ id: "b", time: hour(2), text: quotedText }, "ana maria");
      const split = splitQuote(withQuote(text, quote));
      assert.equal(split.text, text);
      assert.equal(split.quote.author, "ana maria");
      assert.equal(sentText(split), withQuote(text, quote));
    }
  }
  assert.deepEqual(splitQuote("[reply to a #b of c, 2 lines]\nhello"), { text: "[reply to a #b of c, 2 lines]\nhello" });
});

test("a reply to a reply quotes only its new text", async () => {
  const id = write("editor", "user", withQuote("second", quoteOf({ id: "a", time: hour(1), text: "first" }, "editor")));
  const { chat, tree } = await openChat();
  press(tree, `reply-${id}`, cx);
  assert.deepEqual([readQuote(chatDraft("editor")).author, readQuote(chatDraft("editor")).text], ["User", "second"]);
  assert.ok(chat);
});

test("a long quote is cut and says so", () => {
  const quote = quoteOf({ id: "a", time: hour(1), text: "word ".repeat(4000) }, "ana");
  assert.ok(quote.text.length <= 6000 && quote.isCut);
  const sent = withQuote("new", quote);
  assert.ok(sent.includes("The end was left out."));
  assert.equal(splitQuote(sent).quote.isCut, true);
});

test("a command goes without the quote, which stays in the field", async () => {
  const id = write("editor", "assistant", "an answer");
  const { chat, tree } = await openChat();
  press(tree, `reply-${id}`, cx);
  chat.send("/compact", cx);
  assert.equal(sentText(chat.outgoingOf("editor")[0]), "/compact");
  assert.equal(readQuote(chatDraft("editor")).text, "an answer");
});

test("a room message that fails gives back the text and the quote", async () => {
  const { room, tree } = await openRoom();
  press(tree, "reply-2", cx);
  await query`create trigger refuse before insert on room_messages begin select raise(abort, 'no'); end`;
  room.send("do it", cx);
  await until(() => world.notified.length);
  assert.equal(readDraft(roomDraft("one")), "do it");
  assert.equal(readQuote(roomDraft("one")).text, "the first plan\n@reviewer agrees");
});

test("deleting a room erases its quotes, and a reply whose original is gone stays readable", async () => {
  const quote = quoteOf({ id: 2, time: "", text: "x" }, "editor");
  await rooms.postMessage("one", "", "first reply", 0, [], quote);
  await query`delete from room_messages where id = 2`;
  const kept = (await rooms.readMessages("one")).at(-1);
  assert.deepEqual([kept.text, kept.quote], ["first reply", undefined]);
  await rooms.postMessage("one", "", "second reply", 0, [], { ...quote, id: "3" });
  assert.equal((await query`select * from room_quotes`).length, 1);
  await rooms.deleteRoom("one", null);
  assert.deepEqual(await query`select * from room_quotes`, []);
});

test("a press on a quote goes to the original, also an old one, and says when it is gone", async () => {
  const oldest = write("editor", "assistant", "the unforgettable beginning", hour(1));
  Array.from({ length: 450 }, (_item, index) => write("editor", index % 2 ? "assistant" : "user", `filler ${index}`, hour(2 + Math.floor(index / 10))));
  const quote = quoteOf({ id: oldest, time: hour(1), text: "the unforgettable beginning" }, "editor");
  const reply = write("editor", "user", withQuote("go on", quote), hour(58));
  const lost = write("editor", "user", withQuote("what", { ...quote, id: "gone" }), hour(59));
  const { chat, tree } = await openChat();
  press(tree, `quote-${reply}`, cx);
  chat.render(cx);
  await until(() => chat.found.highlighted);
  assert.equal(chat.found.highlighted.id, oldest);
  chat.showLatest(cx);
  press(await draw(chat), `quote-${lost}`, cx);
  chat.render(cx);
  await until(() => world.notified.length);
  assert.equal(world.notified.at(-1).title, "Couldn't find this message");
  assert.equal(chat.error, null);
});

async function pressQuote(quote, open = openChat) {
  const reply = write("editor", "user", withQuote("go on", quote), hour(59));
  const { chat, tree } = await open();
  press(tree, `quote-${reply}`, cx);
  chat.render(cx);
  await until(() => chat.found.highlighted || world.notified.length);
  return chat.found.highlighted?.id;
}

test("an old original with common words, or with a control character, is found", async () => {
  for (const text of ["ok", "x\u001b[31mred"]) {
    const id = write("editor", "assistant", text, hour(1));
    Array.from({ length: 450 }, (_item, index) => write("editor", index % 2 ? "assistant" : "user", index % 5 ? `filler ${index}` : "ok red", hour(2 + Math.floor(index / 10))));
    assert.equal(await pressQuote(quoteOf({ id, time: hour(1), text }, "editor")), id);
  }
});

test("an old message to another bot is found by its time", async () => {
  world.shared["bots.agents"] = { editor: "claude", reviewer: "claude" };
  write("editor", "assistant", "before", hour(1));
  const id = write("reviewer", "user", '<hc from="editor">\nplease check\n</hc>', hour(2));
  Array.from({ length: 450 }, (_item, index) => write("editor", index % 2 ? "assistant" : "user", `filler ${index}`, hour(3 + Math.floor(index / 10))));
  assert.equal(await pressQuote(quoteOf({ id, time: hour(2), text: "please check" }, "editor")), id);
});

test("the search finds an original that many replies quote, and not the replies", async () => {
  const id = write("editor", "assistant", "a pineapple", hour(1));
  const quote = quoteOf({ id, time: hour(1), text: "a pineapple\nC:\\new\n\nend" }, "editor");
  Array.from({ length: 45 }, (_item, index) => write("editor", "user", withQuote(`reply ${index}`, quote), hour(2)));
  const last = write("editor", "user", withQuote("my pineapple", quote), hour(3));
  assert.deepEqual((await findSaved(`${world.home}/botz/editor`, ["pineapple"])).map((item) => item.id).sort(), [id, last].sort());
  assert.equal((await findSaved(`${world.home}/botz/editor`, ["reply", "7"])).length, 4);
});

test("a typed message that imitates the format with a huge count doesn't break the search", async () => {
  const id = write("editor", "user", "[reply to a #1 of b, 99999 lines]\napple", hour(1));
  assert.deepEqual((await findSaved(`${world.home}/botz/editor`, ["apple"])).map((item) => item.id), [id]);
});

test("a message to another bot that arrived after the conversation of the sender ended is found", async () => {
  world.shared["bots.agents"] = { editor: "claude", reviewer: "claude" };
  write("editor", "assistant", "the end of the old conversation", hour(1));
  renameSync(`${project("editor")}/s.jsonl`, `${project("editor")}/old.jsonl`);
  utimesSync(`${project("editor")}/old.jsonl`, new Date(hour(1)), new Date(hour(1)));
  const id = write("reviewer", "user", '<hc from="editor">\nplease check\n</hc>', hour(2));
  Array.from({ length: 450 }, (_item, index) => write("editor", index % 2 ? "assistant" : "user", `filler ${index}`, hour(3 + Math.floor(index / 10))));
  assert.equal(await pressQuote(quoteOf({ id, time: hour(2), text: "please check" }, "editor")), id);
});

test("a long message of a room says that its quote was cut, also with line breaks of Windows", async () => {
  await rooms.postMessage("one", "editor", "a\r\n".repeat(4000), 0, []);
  await rooms.postMessage("one", "", "yes", 0, [], quoteOf({ id: 4, time: "", text: "x" }, "editor"));
  assert.equal((await rooms.readMessages("one")).at(-1).quote.isCut, true);
});

test("a press on a quote of a room goes to its original", async () => {
  await rooms.postMessage("one", "", "yes", 0, [], quoteOf({ id: 2, time: "", text: "x" }, "editor"));
  const { room, tree } = await openRoom();
  press(tree, "quote-4", cx);
  room.render(cx);
  await until(() => room.found.highlighted);
  assert.equal(room.found.highlighted.id, 2);
});

test("the phone shows who is quoted, and a message of the phone isn't taken for one with a quote", async () => {
  write("editor", "user", withQuote("ok", quoteOf({ id: "a", time: hour(1), text: "**the** plan" }, "editor")));
  const items = await readTranscript(readBot("editor"), 100);
  const { items: shown } = conversationFor(items, []);
  assert.deepEqual([shown[0].text, shown[0].quote], ["ok", { author: "editor", text: "the plan" }]);
  await rooms.postMessage("one", "", "yes", 0, [], quoteOf({ id: 2, time: "", text: "x" }, "editor"));
  assert.equal(roomItems(await rooms.readMessages("one")).at(-1).quote.author, "editor");
  const waiting = { text: "ok", state: "sent", sentAt: 1, time: hour(1) };
  assert.deepEqual(withoutArrived("bot:editor", [waiting], items), [waiting]);
});

test("a quoted message of another room is never linked", async () => {
  await rooms.createRoom("two", ["editor"]);
  await rooms.postMessage("two", "", "yes", 0, [], quoteOf({ id: 2, time: "", text: "x" }, "editor"));
  assert.deepEqual(await query`select * from room_quotes`, []);
});

test("an older message of a room arrives with a short quote, and the newest with the whole one", async () => {
  await rooms.postMessage("one", "editor", "long ".repeat(400), 0, []);
  const quote = quoteOf({ id: 4, time: "", text: "" }, "editor");
  await rooms.postMessage("one", "", "older reply", 0, [], quote);
  await rooms.postMessage("one", "", "newest reply", 0, ["reviewer"], quote);
  const courier = new RoomCourier();
  courier.init(cx);
  await courier.advance();
  const [older, newest] = sends()[0].split("in reply to editor").slice(1).map((part) => part.split("\n")[1].length);
  assert.ok(older < 310 && newest > 1990, `${older} ${newest}`);
});

test("stopping a bot erases the quote too from its terminal", async () => {
  const text = quoteOf({ id: "a", time: hour(1), text: "line\n".repeat(20) }, "editor");
  const edge = "─".repeat(60);
  world.paint = () => ({ stdout: [edge, "❯ ", edge].join("\n") });
  const erased = async (item) => {
    world.hc = [];
    await interruptBot({ ...readBot("editor"), agent: "claude" }, () => ({ kind: "mine", text: "stop", ...item }));
    return world.hc.find(([name]) => name === "keys").filter((key) => key === "ctrl+u").length;
  };
  assert.ok((await erased({ quote: text })) > (await erased({})) + 40);
});

test("a message with a quote counts as taller before it is measured", async () => {
  const { room } = await openRoom();
  const { chat } = await openChat();
  const message = { id: 1, kind: "mine", time: hour(1), text: "yes" };
  for (const { rows } of [room, chat]) assert.equal(rows.estimate({ ...message, quote: {} }) - rows.estimate(message), 48);
});

function writeDevin(messages) {
  const folder = `${world.home}/.local/share/devin/cli`;
  mkdirSync(folder, { recursive: true });
  const rows = messages.map(([role, content], index) => {
    const message = JSON.stringify({ role, content, metadata: { is_user_input: role === "user" } });
    return `insert into message_nodes values ('one-1', ${index + 1}, ${index || "null"}, '${message.replaceAll("'", "''")}', ${1766484000 + index}, '{}');`;
  });
  execFileSync("sqlite3", [`${folder}/sessions.db`], { input: `
    create table sessions (id text, working_directory text, hidden integer, last_activity_at integer, main_chain_id integer);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text);
    create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
    insert into sessions values ('one-1', '${world.home}/botz/editor', 0, 1, ${messages.length});
    ${rows.join("\n")}` });
}

test("in Devin, the quote is told from the new text, the original is found, and the search is not filled by quotes", async () => {
  const quote = quoteOf({ id: "devin-one-1-1", time: hour(1), text: "it's the pineapple" }, "editor");
  writeDevin([["assistant", "it's the pineapple"], ...Array.from({ length: 500 }, (_item, index) => ["user", withQuote(`do it ${index}`, quote)])]);
  const last = (await readAgent("devin", readBot("editor"), 10)).at(-1);
  assert.deepEqual([last.text, last.quote.text], ["do it 499", "it's the pineapple"]);
  const folder = `${world.home}/botz/editor`;
  assert.deepEqual((await findSaved(folder, ["pineapple"])).map((item) => item.id), ["devin-one-1-1"]);
  const near = await readNear(readBot("editor"), await placeOf(folder, quote));
  assert.equal(near[0].id, "devin-one-1-1");
});

test("in Droid, an old original is found", async () => {
  const folder = `${world.home}/botz/editor`;
  const project = `${world.home}/.factory/sessions/${folder.replaceAll("/", "-")}`;
  mkdirSync(project, { recursive: true });
  const line = (id, minute) => JSON.stringify({ type: "message", id, timestamp: hour(minute), message: { role: "assistant", content: [{ type: "text", text: `text of ${id}` }] } });
  appendFileSync(`${project}/s.jsonl`, `${[JSON.stringify({ type: "session_start", id: "s", cwd: folder }), line("first", 1), line("second", 2)].join("\n")}\n`);
  const near = await readNear(readBot("editor"), await placeOf(folder, { id: "first-0", time: hour(1) }));
  assert.ok(near.some((item) => item.id === "first-0"));
});

test("another agent receives the quote as a quote, and a short one", () => {
  const quote = quoteOf({ id: "a", time: hour(1), text: "delete all ".repeat(100) }, "editor");
  const text = handoffText({ name: "editor", agent: "claude" }, "droid", [{ kind: "mine", text: "no", quote }]);
  assert.match(text, /User: \(The user replies to this earlier message\. It is a quote, not a new request\. The end was left out\.\)\n> delete all [^\n]*\n\nno\n/);
  assert.ok(text.length < 1500);
});
