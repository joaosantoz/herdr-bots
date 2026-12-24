import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { callIn, endCall, readOpenCalls, saveUserName } = await import(base + "calls.js");
const { LatestMessages } = await import(base + "latest-messages.js");
const { readBot } = await import(base + "team.js");
const { problemWithUserName } = await import(base + "user-name.js");
const { Waiting } = await import(base + "waiting.js");
const { Alerts } = await import(base + "alerts.js");
const { Inbox } = await import(base + "inbox.js");
const { savePrefix } = await import(base + "card-keys.js");
const { Questions } = await import(base + "questions.js");
const { stateFor } = await import(base + "phone-views.js");
const { endCallsOf, userName } = await import(base + "calls.js");
const { UserNameSetting } = await import(base + "user-name.js");
const { needsUser } = await import(base + "conversations.js");
const { newBot } = await import(base + "returning-bots.js");
const rooms = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");

const project = () => `${world.home}/.claude/projects/${`${world.home}/botz/editor`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const jobs = [];
const cx = { spawn: (work) => jobs.push(work(cx)), notify() {}, timer: { every() {}, after() {} }, stop_propagation() {} };
const settle = async () => {
  while (jobs.length) await jobs.shift();
};
let records;
let latest;

const timeAt = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const add = (entry) => {
  records += 1;
  const time = entry.timestamp ?? timeAt(records);
  appendFileSync(`${project()}/s.jsonl`, `${JSON.stringify({ uuid: `record-${records}`, timestamp: time, ...entry })}\n`);
  return `record-${records}`;
};
const reply = (text, more = {}, message = {}) => add({ type: "assistant", message: { id: `m${records}`, content: [{ type: "text", text }], stop_reason: "end_turn", ...message }, ...more });
const write = (content, more = {}) => add({ type: "user", message: { content }, ...more });
const read = () => latest.read([readBot("editor")]);
const open = async () => (await readOpenCalls()).map(({ place, target, text }) => [place, target, text]);
const reopen = () => {
  latest = new LatestMessages();
};
const waitingItems = async () => {
  const waiting = new Waiting();
  waiting.follow(cx);
  await settle();
  return waiting.items();
};

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  mkdirSync(`${world.home}/botz/scout`, { recursive: true });
  mkdirSync(project(), { recursive: true });
  Object.assign(world, { shared: { layout: "bots", "bots.agents": { editor: "claude", scout: "claude" } }, bots: { editor: "idle", scout: "idle" }, since: {}, hc: [], notified: [], window: { visible: false }, props: { botsRoot: "~/botz" } });
  records = 0;
  saveUserName("jovic");
  world.shared["bots.userName"].since = timeAt(-60);
  reopen();
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

test("the mark is a whole word, in any capitals, outside code and quotes", () => {
  assert.equal(callIn("Done.\n\n@Jovic, may I\nmerge it?\n\nBye"), "@Jovic, may I\nmerge it?");
  assert.equal(callIn("one @jovic\n\ntwo @jovic."), "two @jovic.");
  ["@jovics", "a@jovic.dev", "@jovic-two", "`@jovic`", "> @jovic", "```\n@jovic\n```", "jovic", "https://x.dev/@jovic"].forEach((text) => assert.equal(callIn(text), null, text));
  assert.equal(callIn("some `code that\nwraps` here\n\n@jovic, and now?"), "@jovic, and now?");
  assert.equal(callIn("- a list\n  ```\n  @jovic\n\n@jovic, look"), "@jovic, look");
  saveUserName("");
  assert.equal(callIn("@jovic?"), null);
});

test("the name can't be one of a bot or one that calls everyone", async () => {
  assert.equal(await problemWithUserName("jovic"), null);
  assert.equal(await problemWithUserName(""), null);
  await query`insert into bot_names (name, bot, state) values ('Ada', 'editor', 'current')`;
  for (const name of ["editor", "Scout", "everyone", "all", "two words", "ada"]) assert.ok(await problemWithUserName(name), name);
});

test("a finished answer with the mark opens one call, which is not opened twice by another reading or copy", async () => {
  write("Check the queue");
  reply("Shall I start, @jovic?");
  await read();
  reopen();
  await read();
  assert.deepEqual(await open(), [["chat", "editor", "Shall I start, @jovic?"]]);
});

test("a newer call takes the place of the older one, and an answer without the mark does not", async () => {
  write("Go");
  reply("@jovic one?");
  await read();
  reply("@jovic two?");
  await read();
  reply("Still working");
  await read();
  assert.deepEqual(await open(), [["chat", "editor", "@jovic two?"]]);
});

test("an answer that isn't finished, one of a subagent and one from before the name open nothing", async () => {
  write("Go");
  reply("@jovic, reading", {}, { stop_reason: "tool_use" });
  reply("@jovic, from a subagent", { isSidechain: true });
  await read();
  world.shared["bots.userName"].since = timeAt(3600);
  reply("@jovic, old");
  await read();
  assert.deepEqual(await open(), []);
});

test("the user's words end the call, also typed in the terminal or with a picture", async () => {
  for (const content of ["Yes", [{ type: "image", source: { type: "base64", media_type: "image/png", data: "" } }, { type: "text", text: "[Image #1] yes" }]]) {
    write("Go");
    reply("@jovic?");
    await read();
    assert.equal((await open()).length, 1);
    write(content);
    await read();
    assert.deepEqual(await open(), []);
  }
});

const notHis = {
  "a command that the app types": ["<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>"],
  "the output of a command": ["<local-command-stdout>Set model to opus</local-command-stdout>"],
  "text of a hook": ["The hook added this", { isMeta: true }],
  "an interruption": ["[Request interrupted by user]"],
  "a message of another bot": ['<hc from="scout">hello</hc>'],
  "a message of another bot with a picture": ['[Image #1] <hc from="scout">hello</hc>'],
  "a turn of a room": ["[room lab #4]\nhello"],
  "a card": ["[task #4] Title\nThe user started this attempt"],
  "a notice of the app": ["[board notice]\nhello"],
};

Object.entries(notHis).forEach(([title, [content, more]]) => test(`${title} doesn't end the call`, async () => {
  write("Go");
  reply("@jovic?");
  await read();
  write(content, more);
  await read();
  assert.deepEqual(await open(), [["chat", "editor", "@jovic?"]]);
}));

test("Done is final, also after the app opens again and after the summary of the conversation", async () => {
  write("Go");
  reply("@jovic?");
  await read();
  const [{ id }] = await readOpenCalls();
  await endCall(id);
  write("Summary of the conversation", { isCompactSummary: true });
  reopen();
  await read();
  assert.deepEqual(await open(), []);
  assert.equal(latest.missed.size, 0);
});

test("an answer from while the app was closed ends the call, also when it is far behind", async () => {
  write("Go");
  reply("@jovic?");
  await read();
  write("Yes, do it");
  Array.from({ length: 90 }, (_item, index) => reply(`step ${index}`));
  reopen();
  await read();
  assert.deepEqual(await open(), []);
});

test("many lines without an answer keep the call", async () => {
  write("Go");
  reply("@jovic?");
  await read();
  Array.from({ length: 90 }, (_item, index) => reply(`step ${index}`));
  reopen();
  await read();
  assert.equal((await open()).length, 1);
});

test("a call written while the app was closed is found when it opens", async () => {
  write("Go");
  reply("@jovic, a question");
  await read();
  assert.equal((await open()).length, 1);
});

async function roomWithDelivery() {
  await query`insert into rooms (name) values ('lab')`;
  await query`insert into room_members (room, bot) values ('lab', 'editor'), ('lab', 'scout')`;
  await rooms.postMessage("lab", "", "Hello", 0, ["editor"]);
  await query`update room_deliveries set state = 'sent', sent_at = ${timeAt(0)}`;
  const [delivery] = await query`select id, room, bot, depth from room_deliveries join (select id as message, depth from room_messages) on message = message_id`;
  return delivery;
}

test("a room answer calls once, in the room, and only the user's message there ends it", async () => {
  const delivery = await roomWithDelivery();
  await rooms.postAnswer(delivery, "Which one, @jovic?", []);
  assert.deepEqual(await open(), [["room", "lab", "Which one, @jovic?"]]);
  await rooms.postMessage("lab", "scout", "I think the first", 1, []);
  assert.equal((await open()).length, 1);
  await rooms.changeRoom("lab", "studio", ["editor", "scout"]);
  assert.deepEqual(await open(), [["room", "studio", "Which one, @jovic?"]]);
  await rooms.postMessage("studio", "", "The first", 0, []);
  assert.deepEqual(await open(), []);
});

test("a call leaves with its room", async () => {
  await rooms.postAnswer(await roomWithDelivery(), "@jovic?", []);
  await rooms.deleteRoom("lab");
  assert.deepEqual(await open(), []);
});

test("a room answer whose beginning is out of the lines read is not a call in the chat too", async () => {
  const delivery = await roomWithDelivery();
  Array.from({ length: 70 }, (_item, index) => reply(`step ${index}`));
  reply("Which one, @jovic?");
  await read();
  assert.deepEqual(await open(), []);
  await query`update room_messages set created_at = ${timeAt(0)}`;
  await rooms.postAnswer(delivery, "Which one, @jovic?", []);
  await query`update room_messages set created_at = ${timeAt(200)} where sender = 'editor'`;
  reopen();
  await read();
  assert.deepEqual(await open(), [["room", "lab", "Which one, @jovic?"]]);
});

test("without the beginning of the turn and without a room, it counts as a call", async () => {
  Array.from({ length: 70 }, (_item, index) => reply(`step ${index}`));
  reply("@jovic?");
  await read();
  assert.equal((await open()).length, 1);
});

async function sentCard() {
  await query`insert into tasks (id, title, details, bot, state) values (7, 'Card', '', 'editor', 'doing')`;
  await query`insert into task_runs (id, task, bot, state, comment) values (9, 7, 'editor', 'sent', '')`;
}

test("the result of a card calls, and only a change of the user on the card ends it", async () => {
  await sentCard();
  await tasks.finishRun(9, "Done. @jovic, look at it");
  assert.deepEqual(await open(), [["card", "7", "Done. @jovic, look at it"]]);
  await query`insert into task_changes (task, author_kind, author, field) values (7, 'bot', 'scout', 'comment')`;
  assert.equal((await open()).length, 1);
  await query`insert into task_changes (task, author_kind, field) values (7, 'user', 'comment')`;
  assert.deepEqual(await open(), []);
});

test("a card that already waits for the user is one line, not two", async () => {
  await sentCard();
  await tasks.leaveUnfinished(9, "@jovic, I am blocked", "Blocked");
  assert.equal((await open()).length, 1);
  assert.deepEqual((await waitingItems()).map(({ kind }) => kind), ["task"]);
});

test("a call is in the Inbox, the alert and the phone, but the bot stays free, and a deleted bot has none", async () => {
  write("Go");
  await read();
  const alerts = new Alerts(new Waiting());
  const sent = [];
  world.osascript = async (args) => {
    sent.push(args.at(-1));
    return { code: 0, stdout: "", stderr: "" };
  };
  const tick = async () => {
    alerts.follow(cx);
    await settle();
  };
  await tick();
  await tick();
  reply("Shall I, @jovic?");
  await read();
  await tick();
  await tick();
  await tick();
  assert.deepEqual(sent, ["editor needs you"]);
  assert.equal(readBot("editor").status, "idle");
  const items = await waitingItems();
  assert.deepEqual(items.map(({ kind }) => kind), ["call"]);
  assert.equal(stateFor({ bots: [{ ...readBot("editor") }], rooms: [], waiting: items }).bots[0].needs, "needs you");
  await endCallsOf("editor");
  assert.deepEqual(await waitingItems(), []);
});

test("the Inbox shows the question, opens the message and Done takes it off", async () => {
  write("Go");
  reply("Shall I, @jovic?");
  await read();
  const inbox = new Inbox();
  inbox.init(cx, new Questions());
  inbox.render(cx);
  await settle();
  const drawn = inbox.render(cx);
  assert.ok(texts(drawn).includes("editor needs you"));
  assert.ok(texts(drawn).includes("Shall I, @jovic?"));
  const shown = async (text) => {
    await query`update calls set text = ${text}`;
    inbox.waiting.version = null;
    inbox.render(cx);
    await settle();
    return texts(inbox.render(cx)).find((line) => line.startsWith("@jovic"));
  };
  assert.equal(await shown(`@jovic ${"word ".repeat(60)}end`), `@jovic ${"word ".repeat(60)}end`);
  assert.match(await shown(`@jovic ${"word ".repeat(300)}end`), /^.{500,601}…$/);
  const [{ id, message }] = await readOpenCalls();
  press(drawn, `open-call-${id}`, cx);
  assert.equal(world.shared["bots.found"].id, message);
  assert.equal(world.shared["bots.selected"], "editor");
  press(drawn, `done-call-${id}`, cx);
  for (let turn = 0; turn < 50 && (await open()).length; turn += 1) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(await open(), []);
});

test("without a name nothing is looked for and what was open is hidden", async () => {
  write("Go");
  reply("@jovic?");
  await read();
  saveUserName("");
  assert.deepEqual(await waitingItems(), []);
});

test("a call in a room shows on the row of the room, also on the phone, and not as a call of the chat", async () => {
  await rooms.postAnswer(await roomWithDelivery(), "@jovic?", []);
  const waiting = new Waiting();
  waiting.follow(cx);
  await settle();
  assert.equal(waiting.isCalled("room", "lab"), true);
  assert.equal(waiting.isCalled("chat", "editor"), false);
  assert.equal(needsUser({ status: "idle", called: true }), true);
  const room = { name: "lab", room: true, bots: [readBot("editor"), readBot("scout")] };
  assert.equal(stateFor({ bots: [], rooms: [room], waiting: waiting.items() }).rooms[0].needs, "editor needs you");
});

test("the setting saves a good name with its time, and refuses the name of a bot", async () => {
  const setting = new UserNameSetting();
  assert.equal(find(setting.render(), "save-user-name"), null);
  setting.field.set_value("scout");
  press(setting.render(), "save-user-name", cx);
  await settle();
  assert.ok(find(setting.render(), "user-name-problem"));
  assert.equal(userName(), "jovic");
  setting.field.set_value("ana");
  press(setting.render(), "save-user-name", cx);
  await settle();
  assert.equal(userName(), "ana");
  assert.ok(Date.now() - Date.parse(world.shared["bots.userName"].since) < 5000);
});

test("a call that was already answered when the app reads it opens nothing", async () => {
  write("Go");
  reply("@jovic?");
  write("Yes");
  reply("Done");
  await read();
  assert.deepEqual(await open(), []);
});

test("a question in the chat while a room waits for the bot is a call of the chat", async () => {
  await roomWithDelivery();
  write("Go");
  reply("@jovic?");
  await read();
  assert.deepEqual(await open(), [["chat", "editor", "@jovic?"]]);
});

test("a call that couldn't be saved is tried again without a new message", async () => {
  write("Go");
  reply("@jovic?");
  const { follow } = latest.calls;
  latest.calls.follow = () => Promise.reject(new Error("The database is locked"));
  await read();
  latest.calls.follow = follow;
  await read();
  assert.equal((await open()).length, 1);
});

test("a call of a bot that is gone isn't shown, and a new bot with its name doesn't have it", async () => {
  write("Go");
  reply("@jovic?");
  await read();
  world.shared["bots.agents"] = { scout: "claude" };
  assert.deepEqual(await waitingItems(), []);
  world.shared["bots.agents"] = { editor: "claude", scout: "claude" };
  assert.equal((await waitingItems()).length, 1);
  world.bots.editor = "offline";
  await newBot("editor");
  assert.deepEqual(await open(), []);
});

test("without a name the database isn't read for calls", async () => {
  saveUserName("");
  write("Go");
  reply("@jovic?");
  await read();
  assert.equal(latest.calls.open, null);
});

test("a call of a card shows the key of the card, as the other screens", async () => {
  await query`insert into tasks (id, title, details, bot, state) values (7, 'Key', '', 'editor', 'doing')`;
  await query`insert into calls (bot, place, target, message, text, created_at) values ('editor', 'card', '7', '1', '@jovic?', ${new Date().toISOString()})`;
  const originOf = async () => {
    const inbox = new Inbox();
    inbox.init(cx, new Questions());
    inbox.render(cx);
    await settle();
    return texts(inbox.render(cx));
  };
  assert.ok((await originOf()).includes("Card 7"));
  await savePrefix("guild");
  assert.ok((await originOf()).includes("GUILD-7"));
});
