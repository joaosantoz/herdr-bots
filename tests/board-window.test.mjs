import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { announce } = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");

const viewport = 600;
const cardHeight = 200;
const gap = 8;
let board;
let timers;
let notified;
let top;
const host = { ...cx, notify: () => (notified += 1), timer: { every: (time, run) => timers.push([time, run]) } };

async function open(count, width = 1200) {
  await query`
    with recursive numbers(id) as (select 1 union all select id + 1 from numbers where id < ${String(count)} + 0)
    insert into tasks (id, title, details, bot, state) select id, 'Card ' || id, '', 'writer', 'todo' from numbers`;
  announce();
  board = new Board();
  board.init(host);
  board.width = width;
  const scroll = { offset: () => ({ y: top }), viewport_size: () => ({ height: viewport }), content_size: () => ({ height: 0 }), scroll_to_item() {} };
  board.drag.scrolls.todo = scroll;
  board.follow(host);
  await settle();
  notified = 0;
}

const callsOf = (element) => element.node.calls;
const rows = () => find(board.render(host), "cards-todo").node.kids.filter((kid) => callsOf(kid).some(([name, [id]]) => name === "id" && id.startsWith("task-")));
const isFull = (row) => callsOf(row).some(([name]) => name === "on_mouse_down");
const idOf = (row) => Number(callsOf(row).find(([name]) => name === "id")[1][0].slice(5));
const full = () => rows().filter(isFull).map(idOf);
const measure = () => rows().filter(isFull).forEach((row) => callsOf(row).find(([name]) => name === "on_size_change")[1][0]({ width: 180, height: cardHeight }, host));
const tick = () => timers.forEach(([time, run]) => time < 1000 && run(host));
const wheel = () => callsOf(find(board.render(host), "cards-todo")).find(([name]) => name === "on_scroll_wheel")[1][0];

beforeEach(async () => {
  await prepare();
  Object.assign(world.shared, { "bots.view": "board" });
  timers = [];
  notified = 0;
  top = 0;
});
after(cleanUp);

test("only the cards near the visible part are drawn, whatever the size of the board", async () => {
  await open(60);
  const few = full().length;
  assert.ok(few >= 4 && few < 10, `${few} cards`);
  press(board.render(host), "show-more", host);
  assert.deepEqual([rows().length, full().length], [60, few]);
});

test("the cards that are not drawn keep their place, their order and their height", async () => {
  await open(30);
  assert.deepEqual(rows().map(idOf), Array.from({ length: 30 }, (_, index) => 30 - index));
  measure();
  top = 20 * (cardHeight + gap);
  const [first] = rows();
  assert.equal(isFull(first), false);
  assert.deepEqual(callsOf(first).find(([name]) => name === "h")[1], [cardHeight]);
  assert.ok(callsOf(first).some(([name]) => name === "flex_none"));
});

test("scrolling draws the next cards, and asks for nothing while they are ready", async () => {
  await open(30);
  measure();
  const scrolled = wheel();
  top = 20;
  scrolled({}, host);
  assert.equal(notified, 0);
  top = 4000;
  scrolled({}, host);
  assert.equal(notified, 1);
  assert.ok(full().length > 0 && full().every((id) => id < 10), `${full()}`);
});

test("cards that a scroll left behind are drawn a moment later", async () => {
  await open(30);
  board.render(host);
  top = 4000;
  tick();
  assert.equal(notified, 1);
  board.render(host);
  tick();
  assert.equal(notified, 1);
});

test("the last cards are drawn when the column is at its end", async () => {
  await open(30);
  top = 100000;
  assert.ok(full().includes(1) && full().length * (150 + gap) > viewport, `${full()}`);
});

test("a drawing that didn't finish is tried again by itself, and the cards are read again", async () => {
  await open(3);
  const groups = board.groups;
  board.groups = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => board.render(host));
  tick();
  assert.equal(notified, 1);
  board.groups = groups;
  assert.deepEqual(full(), [3, 2, 1]);
  tick();
  assert.equal(notified, 1);
  await query`update tasks set title = 'Renamed' where id = 3`;
  board.unfinished = true;
  tick();
  board.render(host);
  await settle();
  assert.equal(board.tasks.find(({ id }) => id === 3).title, "Renamed");
});

function breakDrawing() {
  const state = { draws: 0, groups: board.groups };
  board.groups = () => {
    state.draws += 1;
    throw new Error("broken card");
  };
  return state;
}

function attempt() {
  const before = notified;
  tick();
  if (notified === before) return null;
  try {
    return board.render(host);
  } catch {
    return null;
  }
}

test("a drawing that fails once comes back by itself", async () => {
  await open(3);
  const { groups } = breakDrawing();
  assert.throws(() => board.render(host));
  board.groups = groups;
  attempt();
  tick();
  assert.equal(notified, 1);
  assert.equal(board.failures, 0);
});

test("a drawing that keeps failing is tried less often, stops reading the cards and says why", async () => {
  await open(3);
  const state = breakDrawing();
  assert.throws(() => board.render(host));
  let last = null;
  for (let count = 0; count < 100; count += 1) last = attempt() ?? last;
  assert.ok(state.draws >= 5 && state.draws <= 12, `${state.draws}`);
  assert.ok(texts(last).includes("broken card"));
  assert.ok(find(last, "retry-board"));
  await query`update tasks set title = 'Renamed' where id = 3`;
  for (let count = 0; count < 200; count += 1) attempt();
  await settle();
  assert.notEqual(board.tasks.find(({ id }) => id === 3).title, "Renamed");
  board.groups = state.groups;
  press(board.render(host), "retry-board", host);
  assert.equal(find(board.render(host), "retry-board"), null);
  await settle();
  assert.equal(board.tasks.find(({ id }) => id === 3).title, "Renamed");
  assert.equal(board.failures, 0);
});

test("scrolling the old picture after a drawing that stopped halfway is safe", async () => {
  await open(30);
  const scrolled = wheel();
  board.bots = () => {
    throw new Error("interrupted");
  };
  world.shared["bots.boardFilter"] = { epic: null, bot: "writer" };
  assert.throws(() => board.render(host));
  scrolled({}, host);
  assert.equal(notified, 0);
});

test("a card can be dropped on one that is not drawn yet", async () => {
  await open(30);
  const card = board.tasks.find(({ id }) => id === 30);
  board.drag.press(card, { name: "writer", status: "idle" });
  const far = rows().find((row) => idOf(row) === 12);
  assert.equal(isFull(far), false);
  const event = { position: { x: 1, y: 1 }, local_position: { x: 1, y: 1 }, bounds: { height: cardHeight } };
  callsOf(far).find(([name]) => name === "on_mouse_move")[1][0](event, host);
  assert.deepEqual(board.drag.card.target, { column: "todo", neighbor: 12, side: "before" });
});

test("dragging near the edge counts the cards that are not drawn", async () => {
  await open(30);
  const asked = [];
  board.drag.scrolls.todo.scroll_to_item = (index) => asked.push(index);
  board.drag.press(board.tasks.find(({ id }) => id === 30), { name: "writer", status: "idle" });
  board.drag.moved = true;
  const edge = rows().filter(isFull).at(-1);
  const event = { position: { x: 1, y: 1 }, local_position: { x: 1, y: cardHeight }, bounds: { height: cardHeight } };
  callsOf(edge).find(([name]) => name === "on_mouse_move")[1][0](event, host);
  assert.deepEqual(asked, [30 - idOf(edge) + 1]);
});

test("a filter that makes a scrolled column short shows its cards at once", async () => {
  await open(30);
  top = 4000;
  board.tasks = board.tasks.filter(({ id }) => id > 27);
  assert.deepEqual(full(), [30, 29, 28]);
});

test("with a zoom, the height of a card is kept in the measure of the board", async () => {
  await open(30);
  const settings = world.settings;
  world.settings = { zoom: 2 };
  measure();
  world.settings = settings;
  assert.equal(board.window.heightOf(30), cardHeight / 2);
});

test("a hidden window asks for no drawing", async () => {
  await open(3);
  board.unfinished = true;
  world.window = { visible: false };
  tick();
  world.window = undefined;
  assert.equal(notified, 0);
});

test("nothing is tried again while another view is open", async () => {
  await open(3);
  board.unfinished = true;
  world.shared["bots.view"] = "inbox";
  tick();
  assert.equal(notified, 0);
});

test("a column that is no longer shown asks for no drawing", async () => {
  await open(30);
  board.render(host);
  board.width = 500;
  board.column = "done";
  board.render(host);
  top = 4000;
  tick();
  assert.equal(notified, 0);
});

test("the cards just above and below the visible part are ready before they are seen", async () => {
  await open(30);
  board.tasks.forEach(({ id }) => board.window.measure(id, { height: cardHeight }));
  top = 10 * (cardHeight + gap);
  assert.deepEqual(full(), [22, 21, 20, 19, 18, 17, 16]);
});
