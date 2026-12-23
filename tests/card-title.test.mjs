import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { card, cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");
const { TaskDialog } = await import(base + "task-dialog.js");

beforeEach(prepare);
after(cleanUp);

async function draw(width = 1200) {
  const board = new Board();
  board.init(cx);
  board.width = width;
  board.follow(cx);
  await settle();
  return board;
}
const shown = (board, id) => texts(find(board.render(cx), `task-${id}`));
const buttons = ["Start", "Move to Backlog", "Move to To do", "Mark done", "Send back", "Try again", "Stop"];
const withoutButtons = (found) => found.filter((text) => !buttons.includes(text));
const full = { title: "Fix the login", details: "The button does nothing", done_when: "It opens" };
const values = (element) => Object.fromEntries(element.node.calls.map(([name, given]) => [name, given[0]]));
const titleOf = (board, id) => find(board.render(cx), `task-${id}`).node.kids.map((kid) => find(kid, "title")).find(Boolean);

test("a card in Backlog and in To do shows only its title and its bot", async () => {
  await card(full);
  await card(full);
  await query`insert or replace into task_skills (task, skill) values (1, 'review')`;
  await t.moveTask(2, "todo", "backlog");
  const board = await draw();
  board.tasks = board.tasks.map((task) => ({ ...task, skill_problem: null }));
  for (const id of [1, 2]) assert.deepEqual(withoutButtons(shown(board, id)), ["Fix the login", "writer", "now"]);
});

test("a card in Done doesn't show the answer, and opening it does", async () => {
  await card(full);
  await t.startTask(1, "todo");
  await query`update task_runs set state = 'answered', reply = 'The button works now', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
  await query`update tasks set state = 'done'`;
  assert.deepEqual(withoutButtons(shown(await draw(), 1)), ["Fix the login", "writer", "now"]);
  world.props = { botsRoot: "~/botz", overlay: "o", part: "task", task: 1 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  assert.ok(texts(dialog.render(cx)).includes("The button works now"));
});

test("a card that needs you says why, and one that waits says for what", async () => {
  await card(full);
  await card({ ...full, title: "Second" });
  await card({ ...full, title: "Third" });
  await query`insert into task_needs (task, needs) values (2, 3)`;
  await t.startTask(1, "todo");
  await t.startTask(2, "todo");
  await query`update task_runs set state = 'failed', reply = 'Blue or red?', problem = 'writer needs something from you' where task = 1`;
  const board = await draw();
  assert.deepEqual(withoutButtons(shown(board, 1)), ["Fix the login", "writer", "now", "writer needs something from you"]);
  assert.deepEqual(withoutButtons(shown(board, 2)).slice(-1), ["Waits for Third"]);
});

test("a title of 200 characters takes at most two lines, in the wide and in the narrow window", async () => {
  await card({ title: "word ".repeat(40).trim() });
  for (const [width, longest] of [[1200, 60], [940, 34], [500, 120]]) {
    const title = titleOf(await draw(width), 1);
    const { max_h, line_height } = values(title);
    assert.equal(max_h, 2 * Number.parseInt(line_height, 10));
    assert.ok(Object.hasOwn(values(title), "overflow_hidden"));
    const [text] = texts(title);
    assert.ok(text.endsWith("…") && text.length - 1 <= longest, text);
  }
});

test("a title is not cut to nothing before the board knows its width", async () => {
  await card(full);
  assert.ok(shown(await draw(0), 1).includes("Fix the login"));
});
