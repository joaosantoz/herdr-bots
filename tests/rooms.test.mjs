import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const source = "../mods/bots/";
const rooms = await import(source + "rooms.js");
const { query } = await import(source + "database.js");
const { RoomCourier } = await import(source + "courier.js");
const { RoomChat } = await import(source + "room.js");
const { roomFor, roomItems } = await import(source + "phone-views.js");
const { readDraft, saveDraft } = await import(source + "drafts.js");
const { RoomSettings } = await import(source + "settings.js");
const { selectRoom } = await import(source + "team.js");

const tasks = [];
const cx = {
  notify() {},
  spawn(task) {
    const run = task(cx);
    tasks.push(run);
    return run;
  },
  timer: { every() {} },
};
const settle = async () => {
  while (tasks.length) await tasks.shift();
};
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (bot, type, text, time = new Date()) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: time.toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`,
  );
const states = async () => Object.fromEntries((await query`select id, state from room_deliveries order by id`).map((row) => [row.id, row.state]));
const messages = () => query`select room, sender, text from room_messages order by id`;
const sends = () => world.hc.filter(([name]) => name === "send");
const interrupts = () => world.hc.filter(([name]) => name === "interrupt").map((args) => args.at(-1));
const arrive = (args) => {
  if (args[0] === "send") {
    const bot = args[3].slice(2);
    world.bots[bot] = "working";
    write(bot, "user", args[4]);
  }
};
let courier;

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["editor", "reviewer", "tester"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  }
  Object.assign(world, {
    shared: {},
    bots: { editor: "idle", reviewer: "idle", tester: "idle" },
    hc: [],
    onHc: arrive,
    notified: [],
    closed: [],
    opened: [],
    failedHc: null,
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
  });
  courier = new RoomCourier();
  courier.init(cx);
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.readRooms();
  selectRoom("one");
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a normal answer is posted once and its mention creates a delivery", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  assert.match(sends()[0][4], /^\[room one #1\]\n\nUser: hi\n\n\(You are editor, in the room one with the user and reviewer\./);
  write("editor", "assistant", "hello @reviewer and @editor");
  world.bots.editor = "done";
  await courier.advance();
  assert.deepEqual((await messages()).at(-1), { room: "one", sender: "editor", text: "hello @reviewer and @editor" });
  assert.deepEqual(await states(), { 1: "answered", 2: "waiting" });
  const [{ message_id, depth }] =
    await query`select message_id, depth from room_deliveries join room_messages on room_messages.id = message_id where room_deliveries.id = 2`;
  assert.deepEqual([message_id, depth], [2, 1]);
});

test("the message that calls the bot arrives whole, however long it is", async () => {
  const text = `${"a long line of the message\n".repeat(740)}Never touch the red file.`;
  assert.ok(text.length > 19000);
  await rooms.postMessage("one", "", text, 0, ["editor"]);
  await courier.advance();
  const prompt = sends()[0][4];
  assert.ok(prompt.includes(`User: ${text}\n\n(You are editor`));
  assert.ok(!prompt.includes("left out"));
});

const longRequest = `${"a long line of the message\n".repeat(260)}Never touch the red file.`;

async function answerFrom(bot, text) {
  await courier.advance();
  write(bot, "assistant", text);
  world.bots[bot] = "idle";
  await courier.advance();
}

test("a bot called by the answer of another receives the user's last message whole, and only once", async () => {
  assert.ok(longRequest.length > 7000);
  await rooms.postMessage("one", "", longRequest, 0, ["editor"]);
  await answerFrom("editor", "@reviewer check it");
  await answerFrom("reviewer", "@editor it is fine");
  await answerFrom("editor", "@reviewer once more");
  await courier.advance();
  const prompts = sends().map((args) => args[4]);
  assert.equal(prompts.length, 4);
  assert.ok(prompts[1].includes(`User: ${longRequest}\n\neditor: @reviewer check it\n\n(You are reviewer`));
  assert.ok(!prompts[1].includes("left out"));
  assert.deepEqual(prompts.map((prompt) => prompt.includes("Never touch the red file.")), [true, true, false, false]);
});

test("only the last message of the user goes whole: earlier ones and those of bots are still cut", async () => {
  await rooms.postMessage("one", "", `first ${longRequest}`, 0, []);
  await rooms.postMessage("one", "", `second ${longRequest}`, 0, []);
  await rooms.createRoom("two", ["editor", "reviewer"]);
  await rooms.postMessage("two", "", "in another room", 0, []);
  await rooms.postMessage("one", "editor", `third ${longRequest}`, 1, []);
  await rooms.postMessage("one", "editor", "@reviewer go", 1, ["reviewer"]);
  await courier.advance();
  const prompt = sends()[0][4];
  assert.ok(prompt.includes(`User: second ${longRequest}\n\neditor: third`));
  assert.equal(prompt.match(/This message is longer/g).length, 2);
  assert.equal(prompt.match(/Never touch the red file/g).length, 1);
});

test("the user's last message goes even with more than 30 newer messages, and a later one of the user doesn't count", async () => {
  await rooms.postMessage("one", "", "older", 0, []);
  await rooms.postMessage("one", "", longRequest, 0, []);
  for (const number of Array(35).keys()) await rooms.postMessage("one", "editor", `answer ${number + 1}.`, 1, number === 34 ? ["reviewer"] : []);
  await rooms.postMessage("one", "", "written after the call", 0, []);
  await courier.advance();
  const prompt = sends()[0][4];
  assert.ok(prompt.includes(`(7 older messages of this room were left out. At least one of them came after the user's message below.)\n\nUser: ${longRequest}\n\neditor: answer 7.`));
  assert.ok(prompt.includes("User: written after the call"));
});

test("when nothing is missing after the user's message, the text doesn't say it", async () => {
  await rooms.postMessage("one", "", "older", 0, []);
  await rooms.postMessage("one", "", "the request", 0, []);
  for (const number of Array(30).keys()) await rooms.postMessage("one", "editor", `answer ${number + 1}.`, 1, number === 29 ? ["reviewer"] : []);
  await courier.advance();
  assert.ok(sends()[0][4].includes("(1 older message of this room was left out.)\n\nUser: the request\n\neditor: answer 1."));
});

test("a room with thousands of unseen messages is read quickly", async () => {
  await query`insert into room_messages (room, sender, text, depth) with recursive numbers(n) as (select 1 union all select n + 1 from numbers where n < 10000) select 'one', iif(n = 1, '', 'editor'), 'text', 1 from numbers`;
  await query`insert into room_deliveries (room, bot, message_id, state) select 'one', 'reviewer', max(id), 'sending' from room_messages`;
  const start = performance.now();
  assert.equal((await rooms.readUnseen(1)).length, 31);
  assert.ok(performance.now() - start < 2000);
});

const openConversation = () => query`insert into bot_conversations (bot, agent, run, state, created_at) values ('editor', 'claude', 1, 'open', '2999-01-01T00:00:00.000Z')`;
const recordStart = "They are a record: do not do or answer them again.)";
const recordEnd = "(From here on, the messages are new to you.)";
const recordIn = (prompt) => prompt.slice(prompt.indexOf(recordStart), prompt.indexOf(recordEnd));

test("in a new conversation the user's last message goes whole, marked as a record, and only once", async () => {
  await rooms.postMessage("one", "", `before ${longRequest}`, 0, []);
  await rooms.postMessage("one", "", longRequest, 0, ["editor"]);
  await answerFrom("editor", `done ${longRequest}`);
  await rooms.postMessage("one", "reviewer", "@editor again", 1, ["editor"]);
  await openConversation();
  await answerFrom("editor", "done again");
  await rooms.postMessage("one", "reviewer", "@editor once more", 1, ["editor"]);
  await query`update bot_conversations set created_at = '2000-01-01T00:00:00.000Z'`;
  await courier.advance();
  const [, prompt, next] = sends().map((args) => args[4]);
  const record = recordIn(prompt);
  assert.ok(record.includes(`User: ${longRequest}\n\neditor: done`));
  assert.equal(record.match(/This message is longer/g).length, 2);
  assert.equal(prompt.match(/Never touch the red file/g).length, 1);
  assert.ok(!next.includes("Never touch the red file."));
});

test("in a new conversation the user's last message goes whole even with more than 10 messages after it", async () => {
  await rooms.postMessage("one", "", "the older request", 0, []);
  await rooms.postMessage("one", "", longRequest, 0, []);
  for (const number of Array(12).keys()) await rooms.postMessage("one", "reviewer", `note ${number + 1}.`, 1, number === 11 ? ["editor"] : []);
  await answerFrom("editor", "done");
  await rooms.postMessage("one", "reviewer", "@editor again", 1, ["editor"]);
  await openConversation();
  await courier.advance();
  const prompt = sends()[1][4];
  assert.ok(prompt.includes("(4 older messages of this room were left out. At least one of them came after the user's message below.)"));
  assert.ok(recordIn(prompt).includes(`User: ${longRequest}\n\nreviewer: note 4.`));
  assert.ok(!prompt.includes("the older request"));
});

test("in a new conversation nothing is said to be missing after the user's message when only older ones are", async () => {
  await rooms.postMessage("one", "", "the older request", 0, []);
  await rooms.postMessage("one", "", "the request", 0, []);
  for (const number of Array(9).keys()) await rooms.postMessage("one", "reviewer", `note ${number + 1}.`, 1, number === 8 ? ["editor"] : []);
  await answerFrom("editor", "done");
  await rooms.postMessage("one", "reviewer", "@editor again", 1, ["editor"]);
  await openConversation();
  await courier.advance();
  const prompt = sends()[1][4];
  assert.ok(prompt.includes("(1 older message of this room was left out.)"));
  assert.ok(recordIn(prompt).includes("User: the request\n\nreviewer: note 1."));
});

test("in a new conversation a new message of the user leaves the older one under the rule of the record", async () => {
  await rooms.postMessage("one", "", longRequest, 0, ["editor"]);
  await answerFrom("editor", "done");
  await rooms.postMessage("one", "", "now this", 0, ["editor"]);
  await openConversation();
  await courier.advance();
  const prompt = sends()[1][4];
  assert.ok(recordIn(prompt).includes("This message is longer"));
  assert.ok(!prompt.includes("Never touch the red file."));
});

test("an older message that is long is cut, and the text says how much is missing", async () => {
  await rooms.postMessage("one", "", `${"x".repeat(5999)}\u{1f600}${"y".repeat(998)}`, 0, []);
  await rooms.postMessage("one", "", "z".repeat(6000), 0, []);
  await rooms.postMessage("one", "", "now you", 0, ["editor"]);
  await courier.advance();
  const prompt = sends()[0][4];
  assert.ok(prompt.isWellFormed());
  assert.ok(prompt.includes(`User: ${"x".repeat(5999)}\n(This message is longer. Its last 1000 characters were left out.)\n\nUser: ${"z".repeat(6000)}\n\nUser: now you\n\n`));
});

test("with 40 unseen messages the bot receives the newest 30 and how many are missing", async () => {
  for (const number of Array(40).keys()) await rooms.postMessage("one", "", `message ${number + 1}.`, 0, number === 39 ? ["editor"] : []);
  await courier.advance();
  const prompt = sends()[0][4];
  assert.match(prompt, /\n\n\(10 older messages of this room were left out\.\)\n\nUser: message 11\.\n\n/);
  assert.ok(prompt.includes("User: message 40."));
  write("editor", "assistant", "done");
  world.bots.editor = "idle";
  await courier.advance();
  for (const number of Array(31).keys()) await rooms.postMessage("one", "", `later ${number + 1}.`, 0, number === 30 ? ["editor"] : []);
  await courier.advance();
  assert.match(sends()[1][4], /\(1 older message of this room was left out\.\)\n\nUser: later 2\./);
});

test("messages that the bot answered with PASS are not counted as left out", async () => {
  for (const number of Array(30).keys()) await rooms.postMessage("one", "", `message ${number + 1}.`, 0, number === 29 ? ["editor"] : []);
  await courier.advance();
  write("editor", "assistant", "PASS");
  world.bots.editor = "idle";
  await courier.advance();
  await rooms.postMessage("one", "", "and now", 0, ["editor"]);
  await courier.advance();
  assert.ok(sends()[1][4].includes("User: and now"));
  assert.ok(!sends()[1][4].includes("User: message 30."));
  assert.ok(!sends()[1][4].includes("left out"));
});

test("with 30 unseen messages nothing is said to be missing", async () => {
  for (const number of Array(30).keys()) await rooms.postMessage("one", "", `message ${number + 1}.`, 0, number === 29 ? ["editor"] : []);
  await courier.advance();
  assert.ok(sends()[0][4].includes("User: message 1."));
  assert.ok(!sends()[0][4].includes("left out"));
});

test("a message whose delivery failed is sent again with the next one", async () => {
  Object.assign(world, { onHc: null, failedHc: "send" });
  await rooms.postMessage("one", "", "the first", 0, ["editor"]);
  await courier.advance();
  assert.deepEqual(await states(), { 1: "failed" });
  Object.assign(world, { onHc: arrive, failedHc: null });
  await rooms.postMessage("one", "", "the second", 0, ["editor"]);
  await courier.advance();
  assert.match(sends()[1][4], /\n\nUser: the first\n\nUser: the second\n\n/);
});

test("rename keeps everything; an answer to the old marker lands in the new name", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await rooms.changeRoom("one", "two", ["editor", "reviewer"]);
  assert.equal(world.shared["bots.selected"], "#two");
  assert.deepEqual(world.shared["bots.rooms"], { two: ["editor", "reviewer"] });
  write("editor", "assistant", "hello");
  world.bots.editor = "idle";
  await courier.advance();
  assert.deepEqual(
    (await messages()).map((row) => [row.room, row.text]),
    [
      ["two", "hi"],
      ["two", "hello"],
    ],
  );
  assert.deepEqual(await states(), { 1: "answered" });
});

test("rename at every database step of delivering and collecting", async () => {
  for (let step = 1; step <= 7; step += 1) {
    const before = `r${step}`;
    const next = `n${step}`;
    await rooms.createRoom(before, ["editor", "reviewer"]);
    world.bots.editor = "idle";
    await rooms.postMessage(before, "", `question ${step}`, 0, ["editor"]);
    let count = 0;
    world.beforeExec = async () => {
      count += 1;
      if (count !== step) return;
      world.beforeExec = null;
      await rooms.changeRoom(before, next, ["editor", "reviewer"]);
    };
    await courier.advance();
    write("editor", "assistant", `answer ${step}`);
    world.bots.editor = "idle";
    await courier.advance();
    world.beforeExec = null;
    const texts = (await messages()).filter((row) => [before, next].includes(row.room));
    const name = texts[0].room;
    assert.equal(count >= step ? next : before, name);
    assert.deepEqual(
      texts,
      [
        { room: name, sender: "", text: `question ${step}` },
        { room: name, sender: "editor", text: `answer ${step}` },
      ],
      `step ${step}`,
    );
    assert.ok(sends().at(-1)[4].includes(`User: question ${step}`), `step ${step}`);
  }
});

test("rename to an existing name is refused and changes nothing", async () => {
  await rooms.createRoom("two", ["editor", "tester"]);
  const before = await query`select * from room_members`;
  await assert.rejects(rooms.changeRoom("one", "two", ["editor", "tester"]), /There is already a room named two/);
  assert.deepEqual(await query`select * from room_members`, before);
  world.beforeExec = async (sql) => {
    if (sql.includes("begin")) {
      world.beforeExec = null;
      await rooms.createRoom("three", ["editor", "reviewer"]);
    }
  };
  await assert.rejects(rooms.changeRoom("one", "three", ["reviewer", "tester"]), /UNIQUE/);
  assert.equal((await query`select * from room_members where room = 'one'`).length, 2);
  await assert.rejects(rooms.changeRoom("gone", "four", ["editor", "reviewer"]), /no longer exists/);
});

test("removing a member closes its open and failed deliveries and drops its late text", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor", "reviewer"]);
  await courier.advance();
  await rooms.changeRoom("one", "one", ["reviewer", "tester"]);
  await courier.advance();
  const open = await query`select bot, state from room_deliveries order by bot`;
  assert.deepEqual(open, [
    { bot: "editor", state: "removed" },
    { bot: "reviewer", state: "sent" },
  ]);
  write("editor", "assistant", "late");
  write("reviewer", "assistant", "@editor @tester go");
  Object.assign(world.bots, { editor: "idle", reviewer: "idle" });
  await courier.advance();
  await courier.advance();
  assert.deepEqual(
    (await messages()).map((row) => row.sender),
    ["", "reviewer"],
  );
  assert.deepEqual(await query`select bot from room_deliveries where message_id = 2`, [{ bot: "tester" }]);
  assert.deepEqual(interrupts(), []);
});

test("a member removed while its answer is being collected posts nothing", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  write("editor", "assistant", "late");
  world.bots.editor = "idle";
  world.beforeExec = async (sql) => {
    if (sql.includes("'answered'")) {
      world.beforeExec = null;
      await rooms.changeRoom("one", "one", ["reviewer", "tester"]);
    }
  };
  await courier.advance();
  assert.deepEqual(
    (await messages()).map((row) => row.sender),
    [""],
  );
  assert.deepEqual(await states(), { 1: "removed" });
});

test("delete clears the database, keeps folders, selects a bot, and nothing late comes back", async () => {
  await rooms.createRoom("two", ["editor", "reviewer"]);
  await rooms.postMessage("two", "", "keep", 0, ["reviewer"]);
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  selectRoom("one");
  await rooms.deleteRoom("one", "editor");
  assert.equal(world.shared["bots.selected"], "editor");
  write("editor", "assistant", "late");
  world.bots.editor = "idle";
  await courier.advance();
  assert.deepEqual(
    (await messages()).map((row) => row.room),
    ["two"],
  );
  assert.deepEqual(await query`select name from rooms`, [{ name: "two" }]);
  assert.equal((await query`select * from room_deliveries where room = 'one'`).length, 0);
  assert.deepEqual(
    readdirSync(`${world.home}/botz`).filter((name) => !name.startsWith("bots.db")),
    ["editor", "reviewer", "tester"],
  );
  await assert.rejects(rooms.postMessage("one", "", "x", 0, ["editor"]), /no longer exists/);
});

test("a reused delivery number never takes the answer of a deleted room", async () => {
  await rooms.postMessage("one", "", "old", 0, ["editor"]);
  await courier.advance();
  await rooms.deleteRoom("one", null);
  rmSync(`${transcript("editor")}/s.jsonl`);
  write("editor", "user", "[room one #1]\n\nUser: old", new Date(Date.now() - 5000));
  write("editor", "assistant", "old answer", new Date(Date.now() - 4000));
  world.bots.editor = "idle";
  world.onHc = null;
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.postMessage("one", "", "new", 0, ["editor"]);
  await courier.advance();
  await courier.advance();
  assert.deepEqual(await states(), { 1: "sent" });
  assert.equal((await messages()).length, 1);
});

test("stop cancels waiting, interrupts only bots on this room's turn", async () => {
  await rooms.createRoom("two", ["tester", "reviewer"]);
  world.bots.reviewer = "working";
  await rooms.postMessage("one", "", "hi", 0, ["editor", "reviewer"]);
  await rooms.postMessage("two", "", "other", 0, ["tester"]);
  await courier.advance();
  await rooms.stopRoom("one");
  assert.deepEqual(await rooms.readDeliveries("one"), []);
  write("editor", "assistant", "partial");
  await courier.advance();
  assert.deepEqual(interrupts(), ["t-editor"]);
  assert.equal(world.hc.filter(([name]) => name === "keys").length, 0);
  assert.deepEqual(await states(), { 1: "stopped", 2: "stopped", 3: "sent" });
  write("editor", "assistant", "late");
  world.bots.editor = "idle";
  await courier.advance();
  assert.deepEqual(
    (await messages()).map((row) => row.sender),
    ["", ""],
  );
  assert.deepEqual(await rooms.readDeliveries("one"), []);
});

test("stop clears the prompt left in the field when the turn had not begun", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await rooms.stopRoom("one");
  await courier.advance();
  assert.deepEqual(interrupts(), ["t-editor"]);
  assert.equal(world.hc.filter(([name]) => name === "keys").length, 1);
});

const partial = (bot, text, reason) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type: "assistant", uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { stop_reason: reason, content: [{ type: "text", text }] } })}\n`,
  );
const roomView = async () => {
  const view = new RoomChat();
  view.init(cx);
  view.render(cx);
  await settle();
  return view;
};

for (const note of ["[Request interrupted by user]", "[Request interrupted by user for tool use]"]) {
  test(`an answer stopped outside the room is not posted, calls nobody and can be asked again: ${note}`, async () => {
    await rooms.postMessage("one", "", "hi", 0, ["editor"]);
    await courier.advance();
    partial("editor", "Half of it, @reviewer should\nTEAM NOTE: half a fact", null);
    write("editor", "user", note);
    world.bots.editor = "idle";
    await courier.advance();
    assert.deepEqual(await states(), { 1: "interrupted" });
    assert.equal((await messages()).length, 1);
    assert.equal((await query`select * from team_notes`).length, 0);
    await courier.advance();
    assert.equal(sends().length, 1);
    const view = await roomView();
    const shown = view.render(cx);
    assert.ok(texts(shown).includes("editor was stopped before it answered"));
    assert.ok(!find(shown, "stop"));
    press(shown, "retry-1", cx);
    await settle();
    assert.deepEqual(await states(), { 1: "waiting" });
    await courier.advance();
    assert.match(sends()[1][4], /User: hi/);
    partial("editor", "The whole answer", "end_turn");
    world.bots.editor = "idle";
    await courier.advance();
    assert.deepEqual((await messages()).at(-1), { room: "one", sender: "editor", text: "The whole answer" });
  });
}

test("a stopped answer stays stopped when the bot goes on with something else", async () => {
  for (const next of ["now something else", '<hc from="t9 reviewer">look at this</hc>']) {
    await rooms.postMessage("one", "", "hi", 0, ["editor"]);
    await courier.advance();
    partial("editor", "Half of it", null);
    write("editor", "user", "[Request interrupted by user]");
    write("editor", "user", next);
    partial("editor", "Another matter, @reviewer", "end_turn");
    world.bots.editor = "idle";
    await courier.advance();
    assert.equal(Object.values(await states()).at(-1), "interrupted");
  }
  assert.ok((await messages()).every((message) => message.sender === ""));
});

for (const reason of [null, "tool_use"]) {
  test(`an answer without its end waits for the record of the stop: ${reason}`, async () => {
    await rooms.postMessage("one", "", "hi", 0, ["editor"]);
    await courier.advance();
    partial("editor", "Half of it, @reviewer", reason);
    world.bots.editor = "idle";
    await courier.advance();
    assert.deepEqual(await states(), { 1: "sent" });
    write("editor", "user", "[Request interrupted by user]");
    await courier.advance();
    assert.deepEqual(await states(), { 1: "interrupted" });
    assert.equal((await messages()).length, 1);
  });
}

test("an answer whose end never comes is a failed one", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  partial("editor", "Half of it, @reviewer", null);
  world.bots.editor = "offline";
  await courier.advance();
  assert.deepEqual(await states(), { 1: "sent" });
  await query`update room_deliveries set sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second')`;
  courier.settled.set("room-1", Date.now() - 21000);
  await courier.advance();
  assert.deepEqual(await states(), { 1: "failed" });
  assert.equal((await messages()).length, 1);
});

test("a stopped answer leaves with its bot and is gone after your next message", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await query`update room_deliveries set state = 'interrupted'`;
  assert.equal((await rooms.readDeliveries("one")).length, 1);
  await rooms.postMessage("one", "", "next", 0, []);
  assert.equal((await rooms.readDeliveries("one")).length, 0);
  await rooms.changeRoom("one", "one", ["reviewer", "tester"]);
  assert.deepEqual(await states(), { 1: "removed" });
});

test("stop leaves a bot alone when it moved on to its own conversation", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  write("editor", "assistant", "answer");
  write("editor", "user", "a private question");
  await rooms.stopRoom("one");
  await courier.advance();
  assert.deepEqual(interrupts(), []);
  assert.deepEqual(await states(), { 1: "stopped" });
  assert.equal((await messages()).length, 1);
});

test("stop during the send interrupts after the prompt arrives", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  world.onHc = async (args) => {
    if (args[0] !== "send") return;
    await rooms.stopRoom("one");
    assert.deepEqual(await courier.nextDeliveries(), []);
  };
  await courier.advance();
  assert.deepEqual(await states(), { 1: "stopping" });
  await courier.advance();
  assert.deepEqual(interrupts(), []);
  assert.deepEqual(await states(), { 1: "stopping" });
  arrive(sends()[0]);
  await courier.advance();
  assert.deepEqual(interrupts(), ["t-editor"]);
  assert.deepEqual(await states(), { 1: "stopped" });
});

test("stop, delete or removal before the send keeps the prompt from going out", async () => {
  const actions = [() => rooms.stopRoom("one"), () => rooms.changeRoom("one", "one", ["reviewer", "tester"]), () => rooms.deleteRoom("one", null)];
  for (const action of actions) {
    for (const moment of ["set state = 'sending'", "current.read_to"]) {
      await rooms.deleteRoom("one", null);
      await rooms.createRoom("one", ["editor", "reviewer"]);
      await rooms.postMessage("one", "", "hi", 0, ["editor"]);
      world.beforeExec = async (sql) => {
        if (sql.includes(moment)) {
          world.beforeExec = null;
          await action();
        }
      };
      await courier.advance();
      assert.equal(world.beforeExec, null);
      assert.equal(sends().length, 0);
      const left = Object.values(await states())[0];
      assert.ok(["stopped", "removed", undefined].includes(left), left);
    }
  }
});

test("a stop with no trace of the prompt ends after the patience", async () => {
  world.onHc = null;
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  await rooms.stopRoom("one");
  await courier.advance();
  assert.deepEqual(await states(), { 1: "stopping" });
  courier.stops.set([...courier.stops.keys()][0], Date.now() - 21000);
  await courier.advance();
  assert.deepEqual(await states(), { 1: "stopped" });
  assert.deepEqual(interrupts(), []);
});

test("a stop is not held up by another bot's slow send", async () => {
  let release;
  world.onHc = (args) => {
    if (args[0] === "send" && args[3] === "t-reviewer")
      return new Promise((resolve) => {
        release = resolve;
      });
    arrive(args);
  };
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await rooms.postMessage("one", "", "hi", 0, ["reviewer"]);
  const slow = courier.advance();
  while (!release || (await states())[1] !== "sent") await new Promise((resolve) => setTimeout(resolve, 10));
  await rooms.stopRoom("one");
  const limit = performance.now() + 10000;
  while (!interrupts().length && performance.now() < limit) await courier.advance();
  assert.deepEqual(interrupts(), ["t-editor"]);
  assert.deepEqual(await states(), { 1: "stopped", 2: "stopping" });
  release();
  await slow;
});

test("a failed delivery can be retried and a stopped one cannot", async () => {
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  world.bots.editor = "idle";
  await courier.advance();
  await rooms.changeDelivery(1, "failed");
  await rooms.changeDelivery(1, "waiting");
  assert.deepEqual(await states(), { 1: "waiting" });
  await rooms.stopRoom("one");
  await rooms.changeDelivery(1, "waiting");
  await rooms.changeDelivery(1, "failed");
  assert.deepEqual(await states(), { 1: "stopped" });
});

test("reading rooms while one is renamed never returns the old list", async () => {
  world.afterExec = async (sql) => {
    if (sql.includes("left join")) {
      world.afterExec = null;
      await rooms.changeRoom("one", "two", ["editor", "reviewer"]);
    }
  };
  assert.deepEqual(
    (await rooms.readRooms()).map((room) => room.name),
    ["two"],
  );
  assert.deepEqual(world.shared["bots.rooms"], { two: ["editor", "reviewer"] });
});

async function pressInSettings(room, change) {
  world.props = { botsRoot: "~/botz", room, overlay: "o1" };
  const dialog = new RoomSettings();
  dialog.init(cx);
  await settle();
  change(dialog);
  await settle();
  assert.equal(dialog.error, null);
}

const rename = (room, name) => pressInSettings(room, (dialog) => {
  dialog.name.type(name, cx);
  press(dialog.render(), "create", cx);
});

const remove = (room) => pressInSettings(room, (dialog) => {
  press(dialog.render(), "delete-room", cx);
  press(dialog.render(), "delete-room", cx);
});

test("a room that isn't open keeps its draft through a rename and loses it on delete", async () => {
  saveDraft("room one", "unfinished");
  saveDraft("quote room one", { text: "quoted" });
  await rename("one", "two");
  assert.deepEqual([readDraft("quote room one"), readDraft("quote room two")], [null, { text: "quoted" }]);
  assert.deepEqual([readDraft("room one"), readDraft("room two")], [null, "unfinished"]);
  await remove("two");
  assert.equal(readDraft("room two"), null);
  assert.equal(readDraft("quote room two"), null);
});

test("the open room keeps its draft through a rename and loses it on delete", async () => {
  const chat = new RoomChat();
  chat.init(cx);
  chat.render(cx);
  await settle();
  chat.message.type("unfinished", cx);
  chat.render(cx);
  await rename("one", "two");
  chat.render(cx);
  await settle();
  assert.deepEqual([chat.name, chat.message.value()], ["two", "unfinished"]);
  await rooms.createRoom("three", ["editor", "reviewer"]);
  selectRoom("three");
  chat.render(cx);
  await settle();
  assert.equal(chat.message.value(), "");
  selectRoom("two");
  chat.render(cx);
  await settle();
  assert.equal(chat.message.value(), "unfinished");
  await remove("two");
  await rooms.createRoom("two", ["editor", "reviewer"]);
  selectRoom("two");
  chat.render(cx);
  await settle();
  assert.equal(chat.message.value(), "");
});

test("the stop button follows open deliveries and removed members keep their messages", async () => {
  const chat = new RoomChat();
  chat.init(cx);
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
  write("editor", "assistant", "from editor");
  world.bots.editor = "idle";
  await courier.advance();
  await rooms.postMessage("one", "", "again", 0, ["reviewer"]);
  chat.render(cx);
  await settle();
  let view = chat.render(cx);
  assert.ok(find(view, "stop") && !find(view, "send"));
  chat.message.type("draft", cx);
  view = chat.render(cx);
  assert.ok(find(view, "stop") && find(view, "send"));
  press(view, "stop", cx);
  await settle();
  await rooms.changeRoom("one", "one", ["reviewer", "tester"]);
  chat.render(cx);
  await settle();
  view = chat.render(cx);
  assert.ok(!find(view, "stop"));
  assert.ok(texts(view).includes("from editor") && texts(view).includes("editor"));
  assert.ok(find(view, "avatar-editor-28"));
  press(view, "room-settings", cx);
  assert.deepEqual(world.opened[0].props, { part: "settings", room: "one", botsRoot: "~/botz" });
});

test("the dialog removes a member without a folder, renames, and deletes on the second press", async () => {
  await rooms.createRoom("old", ["editor", "ghost"]);
  await rooms.readRooms();
  selectRoom("old");
  world.props = { botsRoot: "~/botz", room: "old", overlay: "o1" };
  let dialog = new RoomSettings();
  dialog.init(cx);
  await settle();
  press(dialog.render(), "member-ghost", cx);
  assert.equal(dialog.ready(), false);
  press(dialog.render(), "member-tester", cx);
  dialog.name.type("one", cx);
  press(dialog.render(), "create", cx);
  await settle();
  assert.equal(dialog.error, "There is already a room named one");
  dialog.name.type("New Name", cx);
  press(dialog.render(), "create", cx);
  await settle();
  assert.deepEqual(world.closed, ["o1"]);
  assert.deepEqual(world.shared["bots.rooms"]["new-name"], ["editor", "tester"]);
  world.props = { ...world.props, room: "new-name" };
  dialog = new RoomSettings();
  dialog.init(cx);
  await settle();
  press(dialog.render(), "delete-room", cx);
  press(dialog.render(), "delete-room", cx, { click_count: 2 });
  await settle();
  assert.equal((await query`select name from rooms where name = 'new-name'`).length, 1);
  press(dialog.render(), "delete-room", cx);
  await settle();
  assert.equal((await query`select name from rooms where name = 'new-name'`).length, 0);
  assert.equal(world.shared["bots.selected"], "editor");
});

const ignoredCall = (name) => `${name} wasn't called: the bots called each other too many times in a row.`;

async function linesInRoom() {
  const chat = new RoomChat();
  chat.init(cx);
  chat.render(cx);
  await settle();
  return texts(chat.render(cx)).filter((text) => text.includes("wasn't called"));
}

const linesOnPhone = async () => roomFor(roomItems(await rooms.readMessages("one")), [], []).items.flatMap(({ ignored }) => ignored ?? []);

async function answerAfterThreeCalls(text) {
  await rooms.changeRoom("one", "one", ["editor", "reviewer", "tester"]);
  await rooms.postMessage("one", "", "Start", 0, ["editor"]);
  await answerFrom("editor", "First, @reviewer");
  await answerFrom("reviewer", "Second, @editor");
  await answerFrom("editor", "Third, @reviewer");
  assert.deepEqual([Object.keys(await states()).length, await linesInRoom(), await linesOnPhone()], [4, [], []]);
  await answerFrom("reviewer", text);
}

test("the room and the phone say who the fourth answer in a row didn't call, and nothing is delivered", async () => {
  await answerAfterThreeCalls("Fourth, @editor and @tester");
  assert.deepEqual(await states(), { 1: "answered", 2: "answered", 3: "answered", 4: "answered" });
  const expected = [ignoredCall("editor"), ignoredCall("tester")];
  assert.deepEqual(await linesInRoom(), expected);
  assert.deepEqual(await linesOnPhone(), expected);
  world.shared["bots.names"] = { tester: "poppy" };
  assert.deepEqual(await linesInRoom(), [ignoredCall("editor"), ignoredCall("poppy")]);
});

for (const [note, text] of [["no name", "Fourth, all done"], ["only its author", "Fourth, by @reviewer"], ["a name in code", "Fourth, `@editor`"], ["a name without calling", "Fourth, @@editor"], ["the whole room", "Fourth, @everyone"]]) {
  test(`a fourth answer with ${note} shows no ignored call`, async () => {
    await answerAfterThreeCalls(text);
    assert.equal((await messages()).at(-1).text, text);
    assert.deepEqual([await linesInRoom(), await linesOnPhone()], [[], []]);
  });
}

test("a message of the user starts the count of calls again", async () => {
  await answerAfterThreeCalls("Fourth, @editor");
  await rooms.postMessage("one", "", "@editor go on", 0, ["editor"]);
  await answerFrom("editor", "Again, @tester");
  assert.deepEqual(await states(), { 1: "answered", 2: "answered", 3: "answered", 4: "answered", 5: "answered", 6: "waiting" });
  assert.deepEqual(await linesInRoom(), [ignoredCall("editor")]);
});

test("an older message still says who it didn't call", async () => {
  await answerAfterThreeCalls("Fourth, @editor");
  const [before] = await rooms.readMessagesBefore("one", "", 1);
  const near = await rooms.readMessagesNear("one", before.id);
  assert.deepEqual([before.ignored, near.at(-1).ignored], [["editor"], ["editor"]]);
});
