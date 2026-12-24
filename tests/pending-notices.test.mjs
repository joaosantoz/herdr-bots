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

async function ask(count, state = "failed") {
  for (let number = 0; number < count; number += 1) await rooms.postMessage("one", "", `question ${number}`, 0, ["editor"]);
  await query`update room_deliveries set state = ${state} where state = 'waiting'`;
  await query`update room_messages set sender = 'reviewer' where id < (select max(id) from room_messages)`;
}

async function open() {
  const view = new RoomChat();
  view.init(cx);
  view.render(cx);
  await settle();
  return view;
}

async function again(view) {
  rooms.announce();
  view.render(cx);
  await settle();
  return view.render(cx);
}

const retries = (shown) => Array.from({ length: 80 }, (_, index) => index + 1).filter((id) => find(shown, `retry-${id}`));
const said = (shown) => texts(shown).join("\n");
const size = (element) => (element?.node ? 1 + element.node.kids.reduce((total, kid) => total + size(kid), 0) : 0);

async function failed(count) {
  for (let number = 0; number < count; number += 1) await rooms.postMessage("one", "", `question ${number}`, 0, []);
  await query`insert into room_deliveries (room, bot, message_id, state) select 'one', case when id % 2 then 'editor' else 'reviewer' end, (select max(id) from room_messages), 'failed' from room_messages`;
}

test("with three pending answers each one has its notice", async () => {
  await failed(3);
  const shown = (await open()).render(cx);
  assert.deepEqual(retries(shown), [1, 2, 3]);
  assert.ok(!find(shown, "toggle-pending"));
});

test("with four, one notice says how many, and a click opens and closes the list", async () => {
  await failed(4);
  const view = await open();
  let shown = view.render(cx);
  assert.match(said(shown), /4 answers need attention: 4 failed\neditor, reviewer/);
  assert.deepEqual(retries(shown), []);
  press(shown, "toggle-pending", cx);
  shown = view.render(cx);
  assert.deepEqual(retries(shown), [1, 2, 3, 4]);
  press(shown, "toggle-pending", cx);
  assert.deepEqual(retries(view.render(cx)), []);
});

test("failed, stopped and waiting are counted apart, and come in this order", async () => {
  await failed(4);
  await query`update room_deliveries set state = 'interrupted' where id = 1`;
  world.bots.tester = "blocked";
  await rooms.createRoom("two", ["editor"]);
  await query`insert into room_members (room, bot) values ('one', 'tester')`;
  await query`insert into room_deliveries (room, bot, message_id, state) values ('one', 'tester', 1, 'sent')`;
  const view = await open();
  press(view.render(cx), "toggle-pending", cx);
  const shown = view.render(cx);
  assert.match(said(shown), /5 answers need attention: 3 failed, 1 stopped, 1 waiting/);
  const lines = texts(find(shown, "pending-answers")).filter((text) => /answer|needs you/.test(text));
  assert.deepEqual(lines, ["reviewer didn't answer", "editor didn't answer", "reviewer didn't answer", "editor was stopped before it answered", "tester needs you"]);
});

test("Try again acts on one answer, the list stays open, and three go back to loose notices", async () => {
  await failed(5);
  const view = await open();
  press(view.render(cx), "toggle-pending", cx);
  press(view.render(cx), "retry-2", cx);
  await settle();
  assert.deepEqual(Object.values(await states()), ["failed", "waiting", "failed", "failed", "failed"]);
  let shown = await again(view);
  assert.deepEqual(retries(shown), [1, 3, 4, 5]);
  await query`update room_deliveries set state = 'failed' where id = 2`;
  shown = await again(view);
  assert.deepEqual(retries(shown), [1, 2, 3, 4, 5]);
  await query`update room_deliveries set state = 'answered' where id > 3`;
  shown = await again(view);
  assert.deepEqual(retries(shown), [1, 2, 3]);
  assert.ok(!find(shown, "toggle-pending"));
  await query`update room_deliveries set state = 'failed' where id = 4`;
  assert.deepEqual(retries(await again(view)), []);
});

test("sixty pending answers draw one notice while the list is closed", async () => {
  await failed(60);
  const view = await open();
  const shown = view.render(cx);
  assert.deepEqual(retries(shown), []);
  press(shown, "toggle-pending", cx);
});

test("opening the list keeps the end in view, and doesn't pull someone who reads older messages", async (context) => {
  await failed(4);
  const view = await open();
  const goToEnd = context.mock.method(view.rows, "goToEnd", () => {});
  let isAtEnd = false;
  view.atEnd = () => isAtEnd;
  press(view.render(cx), "toggle-pending", cx);
  view.render(cx);
  assert.equal(goToEnd.mock.callCount(), 0);
  press(view.render(cx), "toggle-pending", cx);
  view.render(cx);
  isAtEnd = true;
  press(view.render(cx), "toggle-pending", cx);
  view.render(cx);
  assert.equal(goToEnd.mock.callCount(), 1);
});

test("the list is shorter in a low window", async () => {
  await failed(4);
  const view = await open();
  view.fitList(500, cx);
  press(view.render(cx), "toggle-pending", cx);
  assert.deepEqual(find(view.render(cx), "pending-answers").node.calls.find(([name]) => name === "max_h")[1], [100]);
  view.fitList(900, cx);
  assert.deepEqual(find(view.render(cx), "pending-answers").node.calls.find(([name]) => name === "max_h")[1], [200]);
});

test("bots that wait keep the order of what they were asked, whatever holds them", async () => {
  await failed(3);
  await query`insert into room_members (room, bot) values ('one', 'tester')`;
  await query`insert into room_deliveries (room, bot, message_id, state) values ('one', 'editor', 1, 'waiting'), ('one', 'tester', 1, 'sent')`;
  world.bots.tester = "blocked";
  world.shared["bots.texts"] = { editor: { address: "t-editor", hasText: false, looks: 9, since: Date.now() - 61000, nextLook: Date.now() + 5000, until: Date.now() + 8000 } };
  const view = await open();
  press(view.render(cx), "toggle-pending", cx);
  const lines = texts(find(view.render(cx), "pending-answers")).filter((text) => /needs you|text box/.test(text));
  assert.deepEqual(lines.map((line) => line.match(/editor|tester/)[0]), ["editor", "tester"]);
});

const scrollOfList = (view) => find(view.render(cx), "pending-answers").node.calls.find(([name]) => name === "track_scroll")[1][0];

test("the list opens at its start after Hide, and Try again leaves it where it is", async () => {
  await failed(5);
  const view = await open();
  press(view.render(cx), "toggle-pending", cx);
  const first = scrollOfList(view);
  press(view.render(cx), "retry-2", cx);
  await settle();
  await again(view);
  assert.equal(scrollOfList(view), first);
  press(view.render(cx), "toggle-pending", cx);
  press(view.render(cx), "toggle-pending", cx);
  assert.notEqual(scrollOfList(view), first);
});

test("another room starts with the list closed, and opening it starts at the top", async () => {
  await failed(4);
  await rooms.createRoom("two", ["editor"]);
  const view = await open();
  press(view.render(cx), "toggle-pending", cx);
  const first = scrollOfList(view);
  view.follow("two", cx);
  assert.equal(view.isListOpen, false);
  await settle();
  await again(view);
  press(view.render(cx), "toggle-pending", cx);
  assert.notEqual(scrollOfList(view), first);
});
