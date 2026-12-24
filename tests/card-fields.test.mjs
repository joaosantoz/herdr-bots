import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, lines, prepare, read, refused, settle, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { cardFields } = await import(base + "card-fields.js");
const { Board } = await import(base + "board.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { boardFor, cardFor } = await import(base + "phone-views.js");

beforeEach(prepare);
after(cleanUp);

const fieldsOf = async (id) => {
  const { priority, type } = await task(id);
  return [priority, type];
};

async function board() {
  const view = new Board();
  view.init(cx);
  view.width = 1200;
  view.follow(cx);
  await settle();
  return view;
}

async function dialog(given) {
  world.props = { ...world.props, part: "task", ...given };
  const view = new TaskDialog();
  view.init(cx);
  await settle();
  return view;
}

const shownCards = (view) => [1, 2, 3, 4, 5].filter((id) => find(view.render(cx), `task-${id}`));

test("the window gives a priority and a type, and the command shows the same with the author", async () => {
  await card();
  const view = await dialog({ task: 1, edit: true });
  press(view.render(cx), "priority-high", cx);
  press(view.render(cx), "type-tech-debt", cx);
  press(view.render(cx), "save-task", cx);
  await settle();
  assert.deepEqual(await fieldsOf(1), ["high", "tech-debt"]);
  assert.deepEqual((await lines(1)).slice(1), ["You changed the priority and type"]);
  assert.match((await as("planner", ["show", "1"])).stdout, /\nBot: writer\nPriority: High\nType: Tech debt\n[\s\S]*the user changed the priority from none to High\n[\s\S]*the user changed the type from none to Tech debt\n/);
  assert.ok(texts((await dialog({ task: 1, edit: false })).render(cx)).includes("To do · writer · High · Tech debt"));
});

test("the command gives, changes and takes the fields, and the window shows them with the author", async () => {
  assert.equal((await as("planner", ["create", "--title", "Fix it", "--bot", "writer", "--priority", "Low", "--type", "tech debt"])).code, 0);
  assert.deepEqual(await fieldsOf(1), ["low", "tech-debt"]);
  await as("planner", ["edit", "1", "--priority", "urgent", ...(await read(1))]);
  assert.equal((await lines(1)).at(-1), "planner changed the priority from Low to Urgent");
  await as("planner", ["edit", "1", "--type", "none", ...(await read(1))]);
  assert.equal((await lines(1)).at(-1), "planner changed the type from Tech debt to none");
  assert.deepEqual(await fieldsOf(1), ["urgent", ""]);
  assert.match((await as("planner", ["edit", "1", "--priority", "urgent", ...(await read(1))])).stdout, /already says that/);
  await as("planner", ["edit", "1", "--title", "Other", ...(await read(1))]);
  assert.deepEqual(await fieldsOf(1), ["urgent", ""]);
});

test("a value that doesn't exist is refused with the right ones, in the command and in the app", async () => {
  await card();
  const before = await total();
  const message = "asap is not a priority. Use urgent, high, medium, low or none. Nothing was changed.";
  await refused(await as("planner", ["edit", "1", "--priority", "ASAP", ...(await read(1))]), message, before);
  await refused(await as("planner", ["create", "--title", "x", "--priority", "asap"]), message, before);
  await refused(await as("planner", ["list", "--priority", "asap"]), message, before);
  await refused(await as("planner", ["edit", "1", "--type", "high'", ...(await read(1))]), "high' is not a type. Use bug, feature, improvement, task, discovery, tech-debt or none. Nothing was changed.", before);
  assert.equal((await as("planner", ["edit", "1", "--type", "", ...(await read(1))])).code, 1);
  await assert.rejects(t.changeTask(1, { type: "high" }), /high is not a type\. Use bug, feature/);
  await assert.rejects(card({ priority: "bug" }), /bug is not a priority/);
  assert.equal(await total(), before);
});

test("the command reads the values from the same list as the app", async () => {
  const saved = await query`select field, value, label from card_values order by field, position`;
  assert.deepEqual(saved, cardFields.flatMap(({ field, choices }) => choices.map(({ value, label }) => ({ field, value, label }))));
  const help = (await as("planner", ["help"])).stdout.replace(" or ", ", ");
  for (const { value } of saved) assert.ok(help.includes(value), value);
});

test("the list filters by each field, and a card without fields is printed as before", async () => {
  await card({ title: "One", priority: "high", type: "bug" });
  await card({ title: "Two", type: "bug", bot: "reviewer" });
  await card({ title: "Three" });
  const list = async (...args) => (await as("planner", ["list", ...args])).stdout.trim().split("\n").map((line) => line.replace(/ +/g, " "));
  assert.deepEqual(await list(), ["3 To do writer Three", "2 To do reviewer Two [Bug]", "1 To do writer One [High, Bug]"]);
  assert.deepEqual(await list("--type", "bug", "--bot", "writer"), ["1 To do writer One [High, Bug]"]);
  assert.deepEqual(await list("--priority", "none"), ["3 To do writer Three", "2 To do reviewer Two [Bug]"]);
});

test("the board filters by a field and by a bot, in the order of To do", async () => {
  await card({ title: "One", type: "bug", priority: "low" });
  await card({ title: "Two", type: "bug", bot: "reviewer" });
  await card({ title: "Three", type: "feature" });
  await card({ title: "Four", type: "bug", priority: "urgent" });
  await t.placeTask(1, "todo", "todo", "before", 4);
  const view = await board();
  assert.equal(find(view.render(cx), "filter-type-discovery"), null);
  press(view.render(cx), "filter-type-bug", cx);
  press(view.render(cx), "filter-writer", cx);
  assert.deepEqual(shownCards(view), [1, 4]);
  assert.deepEqual(texts(find(view.render(cx), "cards-todo")).filter((text) => ["One", "Four"].includes(text)), ["One", "Four"]);
  press(view.render(cx), "filter-priority-low", cx);
  assert.deepEqual(shownCards(view), [1]);
  press(view.render(cx), "show-everything", cx);
  assert.deepEqual(shownCards(view), [1, 2, 3, 4]);
});

test("a filter without cards says so, and a new card clears what would hide it", async () => {
  await card({ type: "bug" });
  await card({ priority: "high" });
  const view = await board();
  press(view.render(cx), "filter-type-bug", cx);
  press(view.render(cx), "filter-priority-high", cx);
  assert.ok(texts(view.render(cx)).includes("No High · Bug tasks"));
  const create = await dialog({ task: null });
  create.title.set_value("New");
  press(create.render(cx), "type-bug", cx);
  press(create.render(cx), "bot-writer", cx);
  press(create.render(cx), "save-task", cx);
  await settle();
  view.render(cx);
  await settle();
  assert.deepEqual(shownCards(view), [1, 3]);
});

test("the card and the phone show the fields, and a card without them looks as before", async () => {
  await card({ priority: "high", type: "bug" });
  await card();
  const view = await board();
  assert.ok(texts(find(view.render(cx), "task-1")).includes("High · Bug"));
  assert.deepEqual(texts(find(view.render(cx), "task-2")).slice(0, 3), ["Fix it", "writer", "now"]);
  const tasks = await t.readTasks();
  const cards = boardFor(tasks).columns.find(({ id }) => id === "todo").cards;
  assert.deepEqual(cards.map(({ marks }) => marks), [[], ["High", "Bug"]]);
  assert.deepEqual(cardFor(tasks[1], await t.readTask(1)).marks, ["High", "Bug"]);
});

test("the priority doesn't move the card, and the fields leave with it", async () => {
  await card({ title: "One" });
  await card({ title: "Two" });
  const order = async () => (await t.readTasks()).toSorted((first, second) => first.position - second.position).map(({ id }) => id);
  const before = await order();
  await t.changeTask(1, { priority: "urgent" });
  assert.deepEqual(await order(), before);
  await t.deleteTask(1);
  assert.deepEqual(await query`select * from card_fields`, []);
});

test("an epic has no fields", async () => {
  const view = await dialog({ task: null });
  assert.ok(find(view.render(cx), "task-priority"));
  press(view.render(cx), "type-bug", cx);
  press(view.render(cx), "kind-epic", cx);
  assert.equal(find(view.render(cx), "task-priority"), null);
  assert.equal(view.values().type, "");
});
