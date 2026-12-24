import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const source = "../mods/bots/";
const rooms = await import(source + "rooms.js");
const { query } = await import(source + "database.js");
const { RoomCourier } = await import(source + "courier.js");
const { RoomChat } = await import(source + "room.js");
const { turnLines } = await import(source + "room-turns.js");
const { roomFor } = await import(source + "phone-views.js");
const { readOpenCalls, saveUserName } = await import(source + "calls.js");
const { selectRoom } = await import(source + "team.js");

const names = ["ana", "bia", "caio", "davi"];
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
let records = 0;
const write = (bot, type, text) => {
  records += 1;
  appendFileSync(`${transcript(bot)}/s.jsonl`, `${JSON.stringify({ type, uuid: `u${records}`, timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`);
};
const sends = () => world.hc.filter(([name]) => name === "send").map((args) => [args[3].slice(2), args[4]]);
const receivers = () => sends().map(([bot]) => bot);
const lastPrompt = (bot) => sends().findLast(([name]) => name === bot)[1];
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const answers = async () => (await query`select sender, text from room_messages where sender <> '' order by id`).map(({ sender, text }) => `${sender}: ${text}`);
const rows = () => query`select bot, state from room_deliveries order by id`;
const user = (text, bots, room = "lab") => rooms.postMessage(room, "", text, 0, bots);
let courier;

async function pass(count = 1) {
  for (let index = 0; index < count; index += 1) await courier.advance();
}

async function answer(bot, text) {
  write(bot, "assistant", text);
  world.bots[bot] = "idle";
  await pass(2);
}

function openApp() {
  world.shared = { ...world.shared, "bots.held": {}, "bots.rests": {} };
  courier = new RoomCourier();
  courier.init({ notify() {}, spawn: (work) => work({}), timer: { every() {} } });
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  names.forEach((bot) => {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  });
  Object.assign(world, {
    shared: { "bots.agents": Object.fromEntries(names.map((bot) => [bot, "claude"])) },
    bots: Object.fromEntries(names.map((bot) => [bot, "idle"])),
    hc: [],
    notified: [],
    failedHc: null,
    beforeExec: null,
    afterExec: null,
    paint: null,
    props: { botsRoot: "~/botz" },
    onHc: (args) => {
      if (args[0] !== "send") return;
      world.bots[args[3].slice(2)] = "working";
      write(args[3].slice(2), "user", args[4]);
    },
  });
  openApp();
  await rooms.createRoom("lab", names);
  await rooms.readRooms();
  selectRoom("lab");
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

test("three bots answer one at a time, and each one receives the answers that came before", async () => {
  await user("@everyone, what do you think?", ["ana", "bia", "caio"]);
  await pass(3);
  assert.deepEqual(receivers(), ["ana"]);
  assert.ok(!lastPrompt("ana").includes("Other bots already answered"));
  await answer("ana", "I like it");
  assert.deepEqual(receivers(), ["ana", "bia"]);
  assert.match(lastPrompt("bia"), /what do you think\?[\s\S]*ana: I like it[\s\S]*Add only what is new[\s\S]*answer just PASS/);
  await answer("bia", "I don't");
  assert.deepEqual(receivers(), ["ana", "bia", "caio"]);
  assert.match(lastPrompt("caio"), /ana: I like it[\s\S]*bia: I don't/);
  await answer("caio", "PASS");
  assert.deepEqual(await answers(), ["ana: I like it", "bia: I don't"]);
  assert.deepEqual((await rows()).map(({ state }) => state), ["answered", "answered", "passed"]);
});

test("the order is the one of the @ in the message", async () => {
  const text = "run `ask @bia`, @caio and then @ana, and @bia";
  await user(text, rooms.mentionedBots(text, names));
  await pass();
  await answer("caio", "one");
  await answer("ana", "two");
  assert.deepEqual(receivers(), ["caio", "ana", "bia"]);
});

for (const status of ["offline", "working", "blocked"]) {
  test(`a bot that is ${status} doesn't hold the others, and answers later with all the answers, once`, async () => {
    world.bots.ana = status;
    await user("@everyone", ["ana", "bia", "caio"]);
    await pass();
    await answer("bia", "from bia");
    await answer("caio", "from caio");
    assert.deepEqual(receivers(), ["bia", "caio"]);
    world.bots.ana = "idle";
    await pass(2);
    assert.deepEqual(receivers(), ["bia", "caio", "ana"]);
    assert.match(lastPrompt("ana"), /bia: from bia[\s\S]*caio: from caio/);
    await answer("ana", "late");
    await pass(2);
    assert.equal(receivers().length, 3);
  });
}

for (const status of ["blocked", "offline"]) {
  test(`a bot that is ${status} in the middle of its answer lets the next one go`, async () => {
    await user("@everyone", ["ana", "bia"]);
    await pass();
    world.bots.ana = status;
    await pass(2);
    assert.deepEqual(receivers(), ["ana", "bia"]);
  });
}

test("a turn of 2 minutes ends by itself, with only the timer of the app, and the late answer isn't asked again", async () => {
  const ticks = [];
  const jobs = [];
  courier = new RoomCourier();
  const cx = { notify() {}, spawn: (work) => jobs.push(work(cx)), timer: { every: (time, run) => time === 1000 && ticks.push(run) } };
  courier.init(cx);
  const tick = async () => {
    ticks.forEach((run) => run(cx));
    while (jobs.length) await jobs.shift();
  };
  await user("@everyone", ["ana", "bia"]);
  for (let count = 0; count < 4; count += 1) await tick();
  assert.deepEqual(receivers(), ["ana"]);
  await query`update room_deliveries set sent_at = ${ago(118)} where bot = 'ana'`;
  for (let count = 0; count < 3; count += 1) await tick();
  assert.deepEqual(receivers(), ["ana"]);
  await query`update room_deliveries set sent_at = ${ago(121)} where bot = 'ana'`;
  const version = rooms.roomsVersion();
  await tick();
  assert.deepEqual(receivers(), ["ana", "bia"]);
  assert.ok(rooms.roomsVersion() >= version);
});

test("two copies of the app never send two at the same time", async () => {
  await user("@everyone", ["ana", "bia"]);
  const [first, second] = await rooms.readOpenDeliveries();
  const claimed = await Promise.all([rooms.claimDelivery(first), rooms.claimDelivery(second), rooms.claimDelivery(first)]);
  assert.equal(claimed.filter(Boolean).length, 1);
});

test("a message that calls one bot goes at once, also while others answer, and rooms don't wait for each other", async () => {
  await rooms.createRoom("den", ["caio", "davi"]);
  await user("@everyone", ["ana", "bia"]);
  await user("@davi", ["davi"]);
  await user("@caio", ["caio"], "den");
  await pass();
  assert.deepEqual(receivers().toSorted(), ["ana", "caio", "davi"]);
});

test("a new message of the user joins the first one for who hasn't answered, with one answer", async () => {
  await user("first question", ["ana", "bia"]);
  await pass();
  await user("second question", ["ana", "bia"]);
  assert.deepEqual(await rows(), [{ bot: "ana", state: "sent" }, { bot: "bia", state: "waiting" }, { bot: "ana", state: "waiting" }]);
  await answer("ana", "from ana");
  assert.deepEqual(receivers(), ["ana", "bia"]);
  assert.match(lastPrompt("bia"), /User: first question[\s\S]*User: second question[\s\S]*ana: from ana/);
  await answer("bia", "from bia");
  assert.deepEqual(receivers(), ["ana", "bia", "ana"]);
  assert.ok(!lastPrompt("ana").includes("first question"));
  assert.match(lastPrompt("ana"), /second question[\s\S]*bia: from bia/);
  await answer("ana", "again");
  await pass(2);
  assert.equal(receivers().length, 3);
});

test("the first message arrives whole after 40 others, and keeps its quote", async () => {
  await user("quoted text", []);
  const [quoted] = await rooms.readMessages("lab");
  world.bots.bia = "offline";
  const long = `first ${"x".repeat(7000)} end`;
  await rooms.postMessage("lab", "", long, 0, ["bia"], { id: quoted.id });
  for (let index = 0; index < 40; index += 1) await rooms.postMessage("lab", "ana", `note ${index}.`, 1, []);
  await user("last one", ["bia"]);
  world.bots.bia = "idle";
  await pass();
  assert.equal(receivers().length, 1);
  assert.ok(lastPrompt("bia").includes(long));
  assert.ok(lastPrompt("bia").includes("in reply to User"));
  assert.ok(lastPrompt("bia").includes("User: last one"));
});

test("the place in the general line counts from the first message", async () => {
  world.bots.bia = "offline";
  await user("first", ["bia"]);
  await query`update room_messages set created_at = ${ago(60)}`;
  await query`insert into bot_messages (sender, receiver, text, created_at, looked_at) values ('ana', 'bia', 'x', ${ago(30)}, ${ago(0)})`;
  await user("second", ["bia"]);
  const [open] = await rooms.readOpenDeliveries();
  assert.ok(Date.parse(open.created_at) < Date.now() - 50000);
  assert.equal(open.depth, 0);
  assert.equal(await rooms.claimDelivery(open), true);
});

test("a message that arrives between the claim and the reading goes with the next delivery", async () => {
  await user("one", ["ana"]);
  const [open] = await rooms.readOpenDeliveries();
  await rooms.claimDelivery(open);
  await user("in the middle", []);
  assert.deepEqual((await rooms.readUnseen(open.id)).map(({ text }) => text), ["one"]);
  await rooms.changeDelivery(open.id, "passed");
  await user("two", ["ana"]);
  const [next] = await rooms.readOpenDeliveries();
  await rooms.claimDelivery(next);
  assert.deepEqual((await rooms.readUnseen(next.id)).map(({ text }) => text), ["in the middle", "two"]);
});

for (const end of ["failed", "interrupted", "stopped"]) {
  test(`a delivery that is ${end} marks nothing as read`, async () => {
    await user("one", ["ana"]);
    const [open] = await rooms.readOpenDeliveries();
    await rooms.claimDelivery(open);
    await query`update room_deliveries set state = ${end}`;
    await user("two", ["ana"]);
    const [next] = await rooms.readOpenDeliveries();
    await rooms.claimDelivery(next);
    assert.deepEqual((await rooms.readUnseen(next.id)).map(({ text }) => text), ["one", "two"]);
  });
}

test("an answer that calls a bot that still waits makes no second delivery, and one that answered goes after who waits", async () => {
  await user("@everyone", ["ana", "bia", "caio"]);
  await pass();
  await answer("ana", "@caio, is it true?");
  assert.equal((await rows()).length, 3);
  await answer("bia", "@ana, are you sure?");
  assert.deepEqual(receivers(), ["ana", "bia", "caio"]);
  assert.equal((await rows()).length, 4);
  await answer("caio", "yes");
  assert.deepEqual(receivers(), ["ana", "bia", "caio", "ana"]);
  assert.match(lastPrompt("ana"), /bia: @ana, are you sure\?[\s\S]*caio: yes/);
});

test("the app closed between two answers sends the rest, once and in the order", async () => {
  await user("@everyone", ["ana", "bia", "caio"]);
  await pass();
  await answer("ana", "from ana");
  openApp();
  await pass(2);
  assert.deepEqual(receivers(), ["ana", "bia"]);
  await answer("bia", "from bia");
  openApp();
  await answer("caio", "from caio");
  assert.deepEqual(receivers(), ["ana", "bia", "caio"]);
  assert.deepEqual(await answers(), ["ana: from ana", "bia: from bia", "caio: from caio"]);
});

test("text not sent in the terminal of the next one lets the others pass", async () => {
  const edge = "─".repeat(60);
  world.paint = (address) => ({ stdout: `${edge}\n❯ ${String(address).includes("bia") ? "a draft" : ""}\n${edge}` });
  await user("@everyone", ["ana", "bia", "caio"]);
  await pass();
  await answer("ana", "from ana");
  await pass(3);
  assert.deepEqual(receivers(), ["ana", "caio"]);
});

test("stop ends the ones that wait, a removed member never holds the turn, and a pause keeps the order", async () => {
  await user("@everyone", ["ana", "bia", "caio"]);
  await pass();
  await rooms.changeRoom("lab", "lab", ["bia", "caio", "davi"]);
  await pass();
  assert.deepEqual(receivers(), ["ana", "bia"]);
  await query`insert into delivery_pauses (id) values (1)`;
  await answer("bia", "from bia");
  assert.deepEqual(receivers(), ["ana", "bia"]);
  await query`delete from delivery_pauses`;
  await pass();
  assert.deepEqual(receivers(), ["ana", "bia", "caio"]);
  await user("@everyone", ["bia", "davi"]);
  await rooms.stopRoom("lab");
  await pass(3);
  assert.ok(!(await rows()).some(({ state }) => state === "waiting"));
});

test("a bot in two rooms answers one at a time and holds only the room where it answers", async () => {
  await rooms.createRoom("den", ["ana", "davi"]);
  await user("@everyone", ["ana", "bia"]);
  await user("@everyone", ["ana", "davi"], "den");
  await pass(2);
  assert.deepEqual(receivers().toSorted(), ["ana", "davi"]);
});

test("the open deliveries of the previous version go out, and its own reading still finds the newest call", async () => {
  await query`insert into room_messages (room, sender, text, depth) values ('lab', '', 'old', 0)`;
  await query`insert into room_deliveries (room, bot, message_id, state) values ('lab', 'ana', 1, 'waiting'), ('lab', 'bia', 1, 'waiting')`;
  await user("new", ["bia"]);
  assert.deepEqual(await query`select bot, message_id from room_deliveries order by id`, [{ bot: "ana", message_id: 1 }, { bot: "bia", message_id: 2 }]);
  await pass();
  assert.deepEqual(receivers(), ["ana"]);
  await answer("ana", "from ana");
  assert.match(lastPrompt("bia"), /User: old[\s\S]*User: new/);
});

test("the room and the phone say who answers, who comes next, and who was passed over and why", async () => {
  Object.assign(world.bots, { caio: "offline", davi: "working" });
  await user("@everyone", names);
  await pass();
  const line = "ana answers now. Next: bia. Passed over for now: caio (offline), davi (busy)";
  const deliveries = await rooms.readDeliveries("lab");
  assert.deepEqual(turnLines(deliveries), [line]);
  assert.ok(roomFor([], deliveries, []).activity.some(({ text }) => text === line));
  const jobs = [];
  const cx = { notify() {}, spawn: (work) => jobs.push(work(cx)), timer: { every() {}, after() {} } };
  const chat = new RoomChat();
  chat.init(cx);
  chat.render(cx);
  while (jobs.length) await jobs.shift();
  assert.ok(texts(chat.render(cx)).includes(line));
  await query`update room_deliveries set sent_at = ${ago(130)} where state = 'sent'`;
  assert.match(turnLines(await rooms.readDeliveries("lab"))[0], /ana \(takes more than 2 minutes\)/);
});

test("one bot alone has no line", async () => {
  await user("hi", ["ana"]);
  await pass();
  assert.deepEqual(turnLines(await rooms.readDeliveries("lab")), []);
});

test("what a delivery read beyond its own message doesn't come again", async () => {
  world.bots.ana = "offline";
  await user("one", ["ana"]);
  await user("read too", []);
  world.bots.ana = "idle";
  await pass();
  await answer("ana", "PASS");
  await user("two", ["ana"]);
  await pass();
  assert.ok(lastPrompt("ana").includes("User: two"));
  assert.ok(!lastPrompt("ana").includes("read too"));
});

test("a long call of another bot arrives whole after 40 newer messages", async () => {
  world.bots.caio = "offline";
  const long = `@caio ${"x".repeat(7000)} end`;
  await rooms.postMessage("lab", "ana", long, 1, ["caio"]);
  for (let index = 0; index < 40; index += 1) await rooms.postMessage("lab", "bia", `note ${index}.`, 1, []);
  world.bots.caio = "idle";
  await pass();
  assert.ok(lastPrompt("caio").includes(long));
});

test("a waiting delivery keeps its depth when an answer calls the same bot", async () => {
  world.bots.bia = "offline";
  await user("@everyone", ["ana", "bia"]);
  await pass();
  await answer("ana", "@bia, look");
  assert.deepEqual((await rooms.readOpenDeliveries()).map(({ bot, depth }) => [bot, depth]), [["bia", 0]]);
});

test("the turns leave with the room", async () => {
  await user("@everyone", ["ana", "bia"]);
  assert.equal((await query`select count(*) as count from room_turns`)[0].count, 2);
  await rooms.deleteRoom("lab", null);
  assert.equal((await query`select count(*) as count from room_turns`)[0].count, 0);
  assert.equal((await query`select count(*) as count from room_calls`)[0].count, 0);
});

test("a free bot that can't receive yet lets the next one go", async () => {
  await query`insert into bot_messages (sender, receiver, text, created_at, looked_at) values ('davi', 'ana', 'x', ${ago(30)}, ${ago(-60)})`;
  await user("@everyone", ["ana", "bia"]);
  await pass(3);
  assert.deepEqual(receivers(), ["bia"]);
});

test("while the terminal of the first one is read, the second one waits", async () => {
  let release;
  const edge = "─".repeat(60);
  const box = { stdout: `${edge}\n❯ \n${edge}` };
  world.paint = (address) => (String(address).includes("ana") && !release ? new Promise((done) => (release = () => done(box))) : box);
  await user("@everyone", ["ana", "bia"]);
  const slow = courier.advance();
  while (!release) await new Promise((done) => setTimeout(done, 5));
  await pass(2);
  assert.deepEqual(receivers(), []);
  release();
  await slow;
  assert.deepEqual(receivers(), ["ana"]);
});

test("a bot called again by a later message still knows that others answered the first one", async () => {
  await user("first question", ["ana", "bia"]);
  await pass();
  write("ana", "assistant", "from ana");
  world.bots.bia = "working";
  world.bots.ana = "idle";
  await pass(2);
  await user("second question", ["bia"]);
  world.bots.bia = "idle";
  await pass();
  assert.match(lastPrompt("bia"), /ana: from ana[\s\S]*second question[\s\S]*Other bots already answered/);
});

test("the note of who is called names the message that calls, when answers came after it", async () => {
  const text = "@ana and @bia, look";
  await user(text, ["ana", "bia"]);
  await pass();
  assert.ok(lastPrompt("ana").includes("(The last message calls you and bia."));
  await answer("ana", "I like it");
  assert.ok(lastPrompt("bia").includes(`(The message that starts with "${text}" calls you and ana.`));
});

test("a message of the user that joins a deep call lets the answer call another bot", async () => {
  world.bots.bia = "offline";
  await rooms.postMessage("lab", "ana", "@bia, deep", 3, ["bia"]);
  await user("@bia, ask caio for the number", ["bia"]);
  await rooms.postMessage("lab", "ana", "@bia, and this", 3, ["bia"]);
  world.bots.bia = "idle";
  await pass();
  await answer("bia", "@caio, what is the number?");
  assert.deepEqual(receivers(), ["bia", "caio"]);
});

for (const text of ["@ana, delete the old branch", "delete the old branch"]) {
  test(`a later message for another bot comes with the note that it is not for this one: ${text}`, async () => {
    world.bots.bia = "offline";
    await user("@bia, review the diff", ["bia"]);
    await user(text, ["ana"]);
    world.bots.bia = "idle";
    await pass(2);
    assert.match(lastPrompt("bia"), /delete the old branch[\s\S]*Other messages above ask something of ana, not of you/);
    assert.ok(!lastPrompt("ana").includes("Other messages above"));
  });
}

test("every message that called a waiting bot arrives whole, also the ones in the middle", async () => {
  world.bots.bia = "offline";
  const middle = `@bia, also ${"x".repeat(7000)} the port`;
  await user("@bia, first", ["bia"]);
  await user(middle, ["bia"]);
  for (let index = 0; index < 35; index += 1) await rooms.postMessage("lab", "ana", `note ${index}.`, 1, []);
  await user("@bia, third", ["bia"]);
  world.bots.bia = "idle";
  await pass();
  assert.ok(lastPrompt("bia").includes(middle));
});

for (const extra of [false, true]) {
  test(`a call that a repeated delivery already answered ends without another send, with newer messages ${extra}`, async () => {
    await user("one", ["bia"]);
    const [first] = await rooms.readOpenDeliveries();
    await rooms.claimDelivery(first);
    await rooms.changeDelivery(first.id, "failed");
    world.bots.bia = "offline";
    await rooms.postMessage("lab", "ana", "@bia, two", 1, ["bia"]);
    await query`update room_deliveries set state = 'waiting' where id = ${String(first.id)}`;
    world.bots.bia = "idle";
    await pass();
    if (extra) await user("something else", []);
    await answer("bia", "for both");
    await pass(2);
    assert.deepEqual(receivers(), ["bia"]);
    assert.deepEqual((await rows()).map(({ state }) => state), ["answered", "passed"]);
  });
}

test("the calls that the previous version left in line go together, and none is left out", async () => {
  world.bots.bia = "offline";
  const call = async (text) => {
    await user(text, []);
    await query`insert into room_deliveries (room, bot, message_id, state) select 'lab', 'bia', max(id), 'waiting' from room_messages`;
  };
  await call("@bia, first");
  await call("@bia, MIDDLE");
  for (let index = 0; index < 35; index += 1) await rooms.postMessage("lab", "ana", `note ${index}.`, 1, []);
  await call("@bia, third");
  world.bots.bia = "idle";
  await pass();
  assert.match(lastPrompt("bia"), /@bia, first[\s\S]*@bia, MIDDLE[\s\S]*@bia, third/);
  await answer("bia", "for the three");
  await pass(3);
  assert.deepEqual(receivers(), ["bia"]);
});

test("a delivery that ends without a send marks nothing as read", async () => {
  await user("one", ["bia"]);
  const [first] = await rooms.readOpenDeliveries();
  await rooms.claimDelivery(first);
  await rooms.changeDelivery(first.id, "failed");
  world.bots.bia = "offline";
  await user("two", ["bia"]);
  await query`update room_deliveries set state = 'waiting' where id = ${String(first.id)}`;
  world.bots.bia = "idle";
  await pass();
  await user("CONTEXT", []);
  await answer("bia", "for both");
  await pass(2);
  await user("@bia, three", ["bia"]);
  await pass();
  assert.match(lastPrompt("bia"), /CONTEXT[\s\S]*three/);
});

test("an answer that calls the user and another bot does both", async () => {
  saveUserName("jovic");
  await user("@ana", ["ana"]);
  await pass();
  await answer("ana", "@jovic, may I?\n\n@bia, look at it");
  assert.deepEqual(receivers(), ["ana", "bia"]);
  assert.deepEqual((await readOpenCalls()).map(({ bot, place, target, text }) => [bot, place, target, text]), [["ana", "room", "lab", "@jovic, may I?"]]);
});
