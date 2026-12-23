import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, lines, prepare, read, refused, settle, start, task, total } from "./support/command.mjs";
const { texts, find } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");

const titles = ["One", "Two", "Three", "Four"];
beforeEach(async () => {
  await prepare();
  for (const title of titles) await card({ title });
});
after(cleanUp);

const order = async (caller, id, ...place) => as(caller, ["order", String(id), ...place, ...(await read(id))]);
async function shown(column = "todo") {
  const board = new Board();
  board.init(cx);
  board.follow(cx);
  await settle();
  board.width = 1200;
  const found = texts(find(board.render(cx), `cards-${column}`));
  return found.filter((text) => [...titles, "New", "Newer", "Newest", "Held"].includes(text));
}
const listed = async (column = "todo") => (await as("planner", ["list", "--column", column])).stdout.split("\n").filter(Boolean).map((line) => line.split(/ +/).at(-1));
async function both(expected, column) {
  assert.deepEqual([await shown(column), await listed(column)], [expected, expected]);
}

test("without an order the cards stay by date, and an order that the user chose is kept when the app opens again", async () => {
  await both(["Four", "Three", "Two", "One"]);
  assert.equal(await t.placeTask(1, "todo", "todo", "before", 4), true);
  await both(["One", "Four", "Three", "Two"]);
  assert.equal(await t.placeTask(4, "todo", "todo", "after", 2), true);
  await both(["One", "Three", "Two", "Four"]);
  assert.deepEqual((await lines(1)).at(-1), "You changed its place in To do");
  assert.deepEqual((await lines(2)).length, 1);
});

test("a card goes to another column in the chosen place, and one that arrives later enters at the end", async () => {
  await t.moveTask(1, "todo", "backlog");
  await t.moveTask(2, "todo", "backlog");
  await both(["Two", "One"], "backlog");
  assert.equal(await t.placeTask(3, "todo", "backlog", "before", 1), true);
  await both(["Two", "Three", "One"], "backlog");
  assert.equal((await lines(3)).at(-1), "You moved it to Backlog");
  await t.placeTask(4, "todo", "backlog", "after", 1);
  await card({ title: "New" });
  await t.moveTask(5, "todo", "backlog");
  await both(["Two", "Three", "One", "Four", "New"], "backlog");
});

test("a card that is started or changes column loses nothing, and comes back to its place", async () => {
  await t.placeTask(1, "todo", "todo", "before", 3);
  await t.startTask(1, "todo");
  await both(["Four", "Three", "Two"]);
  await t.stopTask(1);
  await both(["Four", "One", "Three", "Two"]);
});

test("a card that was away while others changed place comes back to the place that the user chose", async () => {
  await t.placeTask(1, "todo", "todo", "before", 4);
  assert.equal((await start("planner", 1)).code, 0);
  assert.equal((await order("planner", 2, "first")).code, 0);
  await both(["Two", "Four", "Three"]);
  await t.stopTask(1);
  await both(["One", "Two", "Four", "Three"]);
  await refused(await order("planner", 1, "last"), "The user chose the place of card 1. Only the user can change it. Comment on the card to ask.", await total());
  await t.startTask(1, "todo");
  await t.placeTask(3, "todo", "todo", "before", 2);
  await query`update task_runs set state = 'failed', problem = 'Broke' where state = 'waiting'`;
  await t.moveTask(1, "doing", "todo");
  await both(["One", "Three", "Two", "Four"]);
});

test("a bot can't pass a card over one that the user placed and is in progress", async () => {
  await t.placeTask(2, "todo", "todo", "before", 3);
  await t.startTask(2, "todo");
  await both(["Four", "Three", "One"]);
  await refused(await order("planner", 4, "last"), "Card 4 would pass card 2, and the user chose the place of that one. Only the user can do that. Comment on the card to ask.", await total());
  assert.equal((await order("planner", 1, "before", "3")).code, 0);
  await query`update task_runs set state = 'answered'`;
  await query`update tasks set state = 'done' where id = 2`;
  assert.equal((await order("planner", 4, "last")).code, 0);
});

test("a bot can't pass a card over one of the user by taking it to the backlog and back", async () => {
  await t.placeTask(2, "todo", "todo", "before", 3);
  await t.moveTask(1, "todo", "backlog");
  await as("planner", ["move", "4", "backlog", ...(await read(4))]);
  assert.equal((await order("planner", 4, "last")).code, 0);
  await as("planner", ["move", "4", "todo", ...(await read(4))]);
  await both(["Four", "Two", "Three"]);
});

test("after an order the cards that arrive enter at the end, in the order they came", async () => {
  await t.moveTask(1, "todo", "backlog");
  await t.placeTask(2, "todo", "todo", "before", 4);
  await card({ title: "New" });
  await card({ title: "Newer" });
  await t.moveTask(1, "backlog", "todo");
  await card({ title: "Newest" });
  await both(["Two", "Four", "Three", "New", "Newer", "One", "Newest"]);
});

test("the first card of an empty column is placed too", async () => {
  assert.equal(await t.placeTask(1, "todo", "backlog", "after", null), true);
  await as("planner", ["create", "--title", "New", "--bot", "writer"]);
  await both(["One", "New"], "backlog");
  await refused(await order("planner", 5, "first"), "Card 5 would pass card 1, and the user chose the place of that one. Only the user can do that. Comment on the card to ask.", await total());
  assert.equal(await t.placeTask(2, "todo", "backlog", "after", null), true);
  await both(["One", "New", "Two"], "backlog");
});

test("a bot can't bring a card back above the one that the user took to the top", async () => {
  await order("planner", 3, "first");
  await as("planner", ["move", "3", "backlog", ...(await read(3))]);
  await t.placeTask(1, "todo", "todo", "before", 4);
  await as("planner", ["move", "3", "todo", ...(await read(3))]);
  await both(["One", "Three", "Four", "Two"]);
});

test("a card of the user that was started from the backlog doesn't hold the others there", async () => {
  for (const id of [1, 2, 3]) await t.moveTask(id, "todo", "backlog");
  await t.placeTask(2, "backlog", "backlog", "before", 1);
  await t.startTask(2, "backlog");
  await both(["Three", "One"], "backlog");
  assert.equal((await order("planner", 3, "last")).code, 0);
});

test("a card that is started and waits for others doesn't change its place", async () => {
  await t.placeTask(1, "todo", "todo", "before", 4);
  await card({ title: "New" });
  await card({ title: "Newer" });
  await query`insert into task_needs (task, needs) values (5, 1)`;
  await t.startTask(5, "todo");
  await both(["One", "Four", "Three", "Two", "New", "Newer"]);
});

test("a card is not placed when it changed, is with its bot, is an epic or the other card left", async () => {
  const before = await total();
  assert.equal(await t.placeTask(1, "backlog", "todo", "before", 4), false);
  assert.equal(await t.placeTask(1, "todo", "done", "before", 4), false);
  assert.equal(await t.placeTask(1, "todo", "todo", "before", 99), false);
  assert.equal(await t.placeTask(1, "todo", "backlog", "before", 4), false);
  assert.equal(await total(), before);
  await card({ title: "Epic", is_epic: true });
  assert.equal(await t.placeTask(5, "todo", "todo", "before", 4), false);
  assert.equal(await t.placeTask(1, "todo", "todo", "before", 5), false);
  await t.startTask(1, "todo");
  assert.equal(await t.placeTask(1, "doing", "todo", "before", 4), false);
  assert.deepEqual(await query`select * from task_places`, []);
  assert.equal(await t.moveTask(1, "doing", "todo"), false);
});

test("a held card has a place in To do, and others can be put around it", async () => {
  await card({ title: "Held" });
  await query`insert into task_needs (task, needs) values (5, 1)`;
  await t.startTask(5, "todo");
  await both(["Held", "Four", "Three", "Two", "One"]);
  assert.equal(await t.placeTask(1, "todo", "todo", "before", 5), true);
  await both(["One", "Held", "Four", "Three", "Two"]);
  await refused(await order("planner", 5, "last"), "Card 5 was started and waits for other cards, so its place can't be changed now.", await total());
});

test("an owner orders any card and another bot only its own, with the version, in the history", async () => {
  const done = await order("planner", 1, "first");
  assert.deepEqual([done.code, done.stdout], [0, "Card 1 is now number 1 in To do. Its version is now 5.\n"]);
  await order("planner", 4, "last");
  await order("planner", 2, "before", "3");
  await both(["One", "Two", "Three", "Four"]);
  await order("planner", 1, "after", "3");
  await both(["Two", "Three", "One", "Four"]);
  assert.equal((await lines(1)).at(-1), "planner changed its place in To do");
  assert.match((await as("planner", ["show", "1"])).stdout, /planner, a bot, changed its place in To do/);
  await refused(await order("reviewer", 1, "first"), "Card 1 belongs to writer. Only a board owner can change it.", await total());
  assert.equal((await order("writer", 1, "first")).code, 0);
  const old = await read(1);
  await as("planner", ["comment", "1", "Look"]);
  await refused(await as("planner", ["order", "1", "last", ...old]), "Card 1 changed after you read it. Run bots board show 1, and decide again with its new version.", await total());
  const before = await total();
  assert.equal((await order("planner", 1, "first")).stdout, "Card 1 is already in that place. Nothing was changed.\n");
  assert.equal((await order("planner", 1, "before", "2")).stdout, "Card 1 is already in that place. Nothing was changed.\n");
  assert.equal(await total(), before);
});

test("a bot neither moves a card that the user placed nor passes another card over it", async () => {
  await t.placeTask(2, "todo", "todo", "before", 3);
  await both(["Four", "Two", "Three", "One"]);
  const chosen = "The user chose the place of card 2. Only the user can change it. Comment on the card to ask.";
  const passes = (id) => `Card ${id} would pass card 2, and the user chose the place of that one. Only the user can do that. Comment on the card to ask.`;
  await refused(await order("planner", 2, "first"), chosen, await total());
  await refused(await order("planner", 1, "first"), passes(1), await total());
  await refused(await order("planner", 4, "last"), passes(4), await total());
  await refused(await order("planner", 4, "after", "2"), passes(4), await total());
  assert.equal((await order("planner", 1, "after", "2")).code, 0);
  await both(["Four", "Two", "One", "Three"]);
  await refused(await order("planner", 2, "last"), chosen, await total());
  for (const column of ["backlog", "done"])
    await refused(await as("planner", ["move", "2", column, ...(await read(2))]), "The user chose the place of card 2 in To do. Only the user can take it from there. Comment on the card to ask.", await total());
  await as("planner", ["create", "--title", "New", "--bot", "writer", "--column", "todo"]);
  await both(["Four", "Two", "One", "Three", "New"]);
  assert.equal((await start("planner", 2)).code, 0);
});

test("only a card that waits in Backlog or To do is ordered, beside one of the same column", async () => {
  await t.moveTask(4, "todo", "backlog");
  await refused(await order("planner", 1, "before", "4"), "Card 4 is not in To do with card 1.", await total());
  await refused(await order("planner", 1, "before", "99"), "Card 99 is not in To do with card 1.", await total());
  await refused(await order("planner", 1, "before", "1"), "Choose another card to compare with card 1.", await total());
  await t.moveTask(3, "todo", "done");
  await refused(await order("planner", 3, "first"), "Card 3 is not waiting in the backlog or in To do, so its place can't be changed.", await total());
  await t.startTask(1, "todo");
  await refused(await order("planner", 1, "first"), "Card 1 is not waiting in the backlog or in To do, so its place can't be changed.", await total());
  await query`update task_runs set state = 'sent'`;
  await refused(await order("planner", 1, "first"), "Card 1 is with writer now. You can only comment on it.", await total());
  await card({ title: "Epic", is_epic: true });
  await refused(await order("planner", 5, "first"), "Card 5 is an epic. A bot can only read it.", await total());
  for (const place of [[], ["up"], ["before"], ["before", "x"]]) assert.equal((await order("planner", 2, ...place)).code, 2);
  assert.equal((await as("planner", ["order", "2", "first"])).code, 2);
});

test("two orders at the same time keep every card once", async () => {
  const versions = await Promise.all([1, 2, 3].map(read));
  await Promise.all([1, 2, 3].map((id, index) => as("planner", ["order", String(id), "first", ...versions[index]])));
  assert.deepEqual((await shown()).toSorted(), titles.toSorted());
  assert.deepEqual(await query`select position from task_places order by position`, [1, 2, 3, 4].map((position) => ({ position })));
});

test("deleting a card forgets its place", async () => {
  await t.placeTask(1, "todo", "todo", "before", 4);
  await t.deleteTask(1);
  await both(["Four", "Three", "Two"]);
  assert.equal((await query`select count(*) as places from task_places`)[0].places, 3);
  assert.equal(await task(1), undefined);
});
