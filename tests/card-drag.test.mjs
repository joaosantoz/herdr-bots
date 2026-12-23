import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { card, cleanUp, cx, lines, prepare, settle, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { ScrollHandle, find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");

const titles = ["One", "Two", "Three"];
const height = 100;
let board;
let place;

async function open(width = 1200) {
  board = new Board();
  board.init(cx);
  board.width = width;
  await refresh();
}
async function refresh() {
  board.follow(cx);
  await settle();
  board.follow(cx);
  await settle();
}
const handler = (id, name) => find(board.render(cx), id).node.calls.find(([key]) => key === name)[1].at(-1);
const has = (id) => Boolean(find(board.render(cx), id));
const ids = (column) => find(board.render(cx), `cards-${column}`).node.kids.map((kid) => kid?.node?.calls.find(([key]) => key === "id")?.[1][0]).filter((id) => id?.startsWith("task-")).map((id) => Number(id.slice(5)));
const pointer = (more = {}) => ({ position: place, local_position: place, pressed_button: "left", ...more });

function take(id) {
  place = { x: 10, y: 10 };
  handler(`task-${id}`, "on_mouse_down")({ button: "left" }, cx);
  handler("board", "on_window_mouse_move")(pointer(), cx);
}
function hover(targets, half = "top") {
  place = { x: place.x + 20, y: place.y + 20 };
  const y = half === "top" ? 10 : height - 10;
  handler("board", "on_window_mouse_move")(pointer(), cx);
  targets.forEach((id) => handler(id, "on_mouse_move")(pointer({ local_position: { x: 5, y }, bounds: { height } }), cx));
}
async function drop() {
  handler("board", "on_window_mouse_up")({ button: "left" }, cx);
  await settle();
  await refresh();
}
const onCard = (id, column, half) => hover([`task-${id}`, `column-${column}`], half);
const said = () => texts(find(board.render(cx), "drag-refusal")).join("");

beforeEach(async () => {
  await prepare();
  world.opened = [];
  for (const title of titles) await card({ title });
  await open();
});
after(cleanUp);

test("the third card goes to the top, and the order stays when the board opens again", async () => {
  assert.deepEqual(ids("todo"), [3, 2, 1]);
  take(1);
  onCard(3, "todo");
  assert.ok(has("dragged-card"));
  await drop();
  assert.deepEqual(ids("todo"), [1, 3, 2]);
  assert.ok(!has("dragged-card"));
  await open();
  assert.deepEqual(ids("todo"), [1, 3, 2]);
});

test("a card goes to Backlog and back, in the place where it was dropped", async () => {
  take(2);
  hover(["column-backlog"]);
  await drop();
  assert.deepEqual([ids("backlog"), ids("todo")], [[2], [3, 1]]);
  take(2);
  onCard(1, "todo", "bottom");
  await drop();
  assert.deepEqual([ids("backlog"), ids("todo")], [[], [3, 1, 2]]);
  take(3);
  hover(["column-done"]);
  await drop();
  assert.deepEqual([ids("done"), ids("todo")], [[3], [1, 2]]);
  take(3);
  hover(["column-backlog"]);
  await drop();
  assert.deepEqual(ids("backlog"), [3]);
});

test("in a narrow window the name of a column opens it, and the card takes a place there", async () => {
  await t.moveTask(1, "todo", "backlog");
  await t.moveTask(2, "todo", "backlog");
  await open(500);
  take(3);
  hover(["column-backlog"]);
  assert.deepEqual(ids("backlog"), [2, 1]);
  hover(["task-1", "cards-backlog"]);
  await drop();
  assert.deepEqual(ids("backlog"), [2, 3, 1]);
  take(3);
  hover(["column-todo"]);
  await drop();
  assert.deepEqual(ids("todo"), [3]);
  take(3);
  hover(["column-doing"]);
  await drop();
  assert.deepEqual(ids("todo"), [3]);
  take(3);
  hover(["column-backlog"]);
  handler("board", "on_window_mouse_move")(pointer({ pressed_button: undefined }), cx);
  assert.deepEqual(ids("todo"), [3]);
  take(3);
  hover(["column-backlog"]);
  await t.moveTask(3, "todo", "done");
  await drop();
  assert.match(said(), /^The board changed/);
  assert.equal(board.column, "todo");
});

test("Doing and Needs you accept no card, and the board says why until the next drag", async () => {
  const before = await total();
  take(1);
  hover(["column-doing"]);
  assert.ok(texts(find(board.render(cx), "dragged-card")).includes("A card enters Doing only with Start."));
  await drop();
  assert.equal(said(), "A card enters Doing only with Start. Nothing was changed.");
  take(1);
  hover(["column-attention"]);
  await drop();
  assert.equal(said(), "A card enters Needs you by itself, when its bot needs something from you. Nothing was changed.");
  assert.equal(await total(), before);
  assert.deepEqual(await query`select * from task_runs`, []);
  take(1);
  onCard(3, "todo");
  await drop();
  assert.equal(said(), "");
});

test("a card that was started or waits for others has to be stopped first", async () => {
  await query`insert into task_needs (task, needs) values (2, 1)`;
  await t.startTask(2, "todo");
  await t.startTask(3, "todo");
  await query`update task_runs set state = 'sent' where task = 3`;
  await refresh();
  const before = await total();
  take(2);
  onCard(1, "todo", "bottom");
  await drop();
  assert.equal(said(), "This card was started and waits for other tasks. Stop it before you move it. Nothing was changed.");
  take(3);
  hover(["column-done"]);
  await drop();
  assert.equal(said(), "This card was started with writer. Stop it before you move it. Nothing was changed.");
  assert.equal(await total(), before);
});

test("a failed card goes where its buttons take it", async () => {
  await t.startTask(3, "todo");
  await query`update task_runs set state = 'failed', problem = 'Broke'`;
  await open();
  assert.deepEqual(ids("attention"), [3]);
  take(3);
  hover(["column-backlog"]);
  await drop();
  assert.equal(said(), "A card in Needs you can't go to Backlog. Move it to To do first. Nothing was changed.");
  take(3);
  onCard(1, "todo");
  await drop();
  assert.deepEqual(ids("todo"), [2, 3, 1]);
});

test("with a filter a card enters a column whose cards are hidden", async () => {
  await card({ title: "Hidden", bot: "reviewer" });
  await t.moveTask(4, "todo", "backlog");
  world.shared["bots.boardFilter"] = { epic: null, bot: "writer" };
  await open();
  assert.deepEqual(ids("backlog"), []);
  take(1);
  hover(["column-backlog"]);
  await drop();
  assert.deepEqual([ids("backlog"), said()], [[1], ""]);
  world.shared["bots.boardFilter"] = null;
  assert.deepEqual(ids("backlog"), [4, 1]);
});

test("a failed card without its skill says to choose one", async () => {
  await t.startTask(3, "todo");
  await query`update task_runs set state = 'failed', problem = 'Broke'`;
  await open();
  board.tasks = board.tasks.map((found) => (found.id === 3 ? { ...found, skill_problem: "gone" } : found));
  take(3);
  onCard(1, "todo");
  await drop();
  assert.equal(said(), "Choose a skill for this card before you move it. Nothing was changed.");
});

test("a card that changed, or whose neighbor left, during the drag stays where it is", async () => {
  take(1);
  onCard(3, "todo");
  await t.moveTask(1, "todo", "backlog");
  await refresh();
  await drop();
  assert.match(said(), /^The board changed while you dragged the card/);
  assert.equal((await task(1)).state, "backlog");
  take(2);
  onCard(1, "backlog");
  await t.moveTask(1, "backlog", "done");
  await drop();
  assert.match(said(), /^The board changed/);
  assert.equal((await task(2)).state, "todo");
  take(2);
  onCard(3, "todo");
  await t.deleteTask(2);
  await refresh();
  await drop();
  assert.deepEqual(ids("todo"), [3]);
});

test("dropping in the same place, outside the columns or after losing the button changes nothing", async () => {
  const before = await total();
  for (const [id, half] of [[3, "bottom"], [1, "top"], [2, "top"]]) {
    take(2);
    onCard(id, "todo", half);
    await drop();
  }
  take(1);
  onCard(3, "todo");
  hover([]);
  await drop();
  take(1);
  onCard(3, "todo");
  handler("board", "on_window_mouse_move")(pointer({ pressed_button: undefined }), cx);
  await drop();
  assert.equal(await total(), before);
  assert.deepEqual(await query`select * from task_places`, []);
  assert.equal(said(), "");
});

test("the scroll areas are created with the board, because the kit refuses them while it draws", () => {
  const create = ScrollHandle.new;
  ScrollHandle.new = () => assert.fail("created while drawing");
  try {
    board.render(cx);
    board.width = 500;
    board.render(cx);
  } finally {
    ScrollHandle.new = create;
  }
});

test("the dragged card follows the pointer with any zoom", () => {
  world.settings = { zoom: 2 };
  try {
    take(1);
    onCard(3, "todo");
    const { calls } = find(board.render(cx), "dragged-card").node;
    assert.deepEqual(["left", "top"].map((side) => calls.find(([key]) => key === side)[1][0]), [27, 27]);
  } finally {
    delete world.settings;
  }
});

test("a click still opens the card, a drag doesn't, and a button never begins a drag", async () => {
  take(1);
  handler("board", "on_window_mouse_up")({ button: "left" }, cx);
  press(board.render(cx), "task-1", cx);
  assert.equal(world.opened.length, 1);
  take(1);
  onCard(1, "todo");
  await drop();
  press(board.render(cx), "task-1", cx);
  assert.equal(world.opened.length, 1);
  let stopped = 0;
  handler("start", "on_mouse_down")({ button: "left" }, { ...cx, stop_propagation: () => (stopped += 1) });
  assert.equal(stopped, 1);
});

test("near the edge the column shows the next card, not more than once in a moment", async () => {
  const asked = [];
  board.drag.scrolls.todo = { ...ScrollHandle.new(), scroll_to_item: (index) => asked.push(index) };
  take(3);
  onCard(2, "todo", "bottom");
  onCard(2, "todo", "bottom");
  assert.deepEqual(asked, [2]);
  board.drag.scrolledAt = 0;
  onCard(2, "todo", "top");
  assert.deepEqual(asked, [2, 0]);
  board.drag.scrolledAt = 0;
  onCard(1, "todo", "bottom");
  board.drag.scrolledAt = 0;
  onCard(3, "todo", "top");
  assert.deepEqual(asked, [2, 0, 2, 0]);
});

test("a database from before opens with every card in its column and in the order of the screen", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const schema = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(schema, /task_places|card_places/);
  execFileSync("sqlite3", [path, `${schema}; insert into tasks (id, title, details, bot, state, created_at) values
    (1, 'A', '', 'writer', 'todo', '2026-01-03T00:00:00Z'), (2, 'B', '', 'writer', 'todo', '2026-01-01T00:00:00Z'), (3, 'C', '', 'writer', 'todo', '2026-01-02T00:00:00Z'),
    (4, 'D', '', 'writer', 'backlog', '2026-01-01T00:00:00Z'), (5, 'E', '', 'writer', 'backlog', '2026-01-01T00:00:00Z'), (6, 'F', '', 'writer', 'done', '2026-01-01T00:00:00Z'), (7, 'G', '', 'writer', 'doing', '2026-01-01T00:00:00Z');
    insert into task_runs (task, bot, comment, state, ended_at) values (2, 'writer', '', 'stopped', '2026-01-04T00:00:00Z'), (6, 'writer', '', 'answered', '2026-01-02T00:00:00Z'), (7, 'writer', '', 'failed', '2026-01-02T00:00:00Z');`]);
  world.shared["bots.tasksVersion"] = 1000;
  await open();
  assert.deepEqual(["backlog", "todo", "attention", "done"].map(ids), [[5, 4], [2, 1, 3], [7], [6]]);
  take(3);
  onCard(2, "todo");
  await drop();
  assert.deepEqual(ids("todo"), [3, 2, 1]);
  assert.equal((await lines(3)).at(-1), "You changed its place in To do");
});
