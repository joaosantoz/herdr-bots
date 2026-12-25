import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, lines, prepare, read, refused, settle, task, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { Board } = await import(base + "board.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { boardFor } = await import(base + "phone-views.js");

beforeEach(prepare);
after(cleanUp);

const projectOf = async (id) => [(await task(id)).project, (await t.readTask(id)).project];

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

async function save(view) {
  press(view.render(cx), "save-task", cx);
  await settle();
}

const shownCards = (view) => [1, 2, 3, 4].filter((id) => find(view.render(cx), `task-${id}`));

test("the window writes a project, takes one from another card and clears it, with the history", async () => {
  await card();
  await card({ project: "Website" });
  const first = await dialog({ task: 1, edit: true });
  first.project.set_value("  web\u200bSITE ");
  await save(first);
  assert.deepEqual(await projectOf(1), ["Website", "Website"]);
  assert.equal((await lines(1)).at(-1), "You changed the project from none to Website");
  const second = await dialog({ task: 1, edit: true });
  second.project.set_value("Mobile app");
  await save(second);
  const third = await dialog({ task: 2, edit: true });
  press(third.render(cx), "project-Mobile app", cx);
  await save(third);
  assert.deepEqual(await projectOf(2), ["Mobile app", "Mobile app"]);
  const last = await dialog({ task: 2, edit: true });
  press(last.render(cx), "no-project", cx);
  await save(last);
  assert.deepEqual(await projectOf(2), ["", ""]);
  assert.equal((await lines(2)).at(-1), "You changed the project from Mobile app to none");
  assert.match((await as("planner", ["show", "1"])).stdout, /\nProject: Mobile app\n[\s\S]*the user changed the project from none to Website\n[\s\S]*the user changed the project from Website to Mobile app\n/);
});

test("a long project is refused, and other changes keep the project", async () => {
  await card({ project: "Website" });
  const view = await dialog({ task: 1, edit: true });
  view.project.set_value("x".repeat(25));
  await save(view);
  assert.match(view.error, /use up to 24 characters for the project/);
  assert.equal((await task(1)).project, "Website");
  await t.changeTask(1, { title: "Other", priority: "high" });
  assert.equal((await task(1)).project, "Website");
});

test("only one card with a project can change its capitals", async () => {
  await card({ project: "website" });
  const view = await dialog({ task: 1, edit: true });
  view.project.set_value("Website");
  await save(view);
  assert.equal((await task(1)).project, "Website");
  await as("planner", ["edit", "1", "--project", "WebSite", ...(await read(1))]);
  assert.equal((await task(1)).project, "WebSite");
});

test("the command gives, changes and takes the project, and prints it", async () => {
  await card({ project: "Website" });
  assert.equal((await as("planner", ["create", "--title", "Fix it", "--bot", "writer", "--project", "website", "--type", "bug"])).code, 0);
  assert.equal((await task(2)).project, "Website");
  await as("planner", ["edit", "2", "--project", "It's; \"x\" | y", ...(await read(2))]);
  assert.equal((await task(2)).project, "It's; \"x\" | y");
  assert.equal((await lines(2)).at(-1), "planner changed the project from Website to It's; \"x\" | y");
  assert.match((await as("planner", ["show", "2"])).stdout, /\nProject: It's; "x" \| y\nType: Bug\n[\s\S]*planner, a bot, changed the project from Website to It's; "x" \| y\n/);
  await as("planner", ["edit", "2", "--title", "Other", ...(await read(2))]);
  assert.equal((await task(2)).project, "It's; \"x\" | y");
  await as("planner", ["edit", "2", "--project", "None", ...(await read(2))]);
  assert.deepEqual([(await task(2)).project, (await task(2)).type], ["", "bug"]);
  const before = await total();
  await refused(await as("planner", ["edit", "1", "--project", "x".repeat(25), ...(await read(1))]), "The project has more than 24 characters. Nothing was changed.", before);
  await refused(await as("planner", ["create", "--title", "x", "--project", "x".repeat(25)]), "The project has more than 24 characters. Nothing was changed.", before);
});

test("the list filters by project, and prints it before the other fields", async () => {
  await card({ title: "One", project: "Website", priority: "high", type: "bug" });
  await card({ title: "Two", project: "Mobile" });
  await card({ title: "Three" });
  const list = async (...args) => (await as("planner", ["list", ...args])).stdout.trim().split("\n").map((line) => line.replace(/ +/g, " "));
  assert.deepEqual(await list(), ["3 To do writer Three", "2 To do writer Two [Mobile]", "1 To do writer One [Website, High, Bug]"]);
  assert.deepEqual(await list("--project", "website"), ["1 To do writer One [Website, High, Bug]"]);
  assert.deepEqual(await list("--project", "none"), ["3 To do writer Three"]);
  assert.deepEqual(await list("--project", "Other"), ["No cards."]);
});

test("the board shows the project, filters by it, and a new card of another one clears the filter", async () => {
  await card({ title: "One", project: "Website", type: "bug" });
  await card({ title: "Two", project: "Mobile", type: "bug" });
  await card({ title: "Three" });
  const view = await board();
  assert.ok(texts(find(view.render(cx), "task-1")).includes("Website · Bug"));
  assert.deepEqual(texts(find(view.render(cx), "field-filter")), ["Mobile", "Website", "Bug"]);
  press(view.render(cx), "filter-project-Website", cx);
  press(view.render(cx), "filter-type-bug", cx);
  assert.deepEqual(shownCards(view), [1]);
  const create = await dialog({ task: null });
  create.title.set_value("New");
  press(create.render(cx), "project-Mobile", cx);
  press(create.render(cx), "type-bug", cx);
  press(create.render(cx), "bot-writer", cx);
  await save(create);
  view.render(cx);
  await settle();
  assert.deepEqual(shownCards(view), [1, 2, 4]);
  const cards = boardFor(await t.readTasks()).columns.find(({ id }) => id === "todo").cards;
  assert.ok(cards.some(({ marks }) => marks.join() === "Website,Bug"));
});

test("a project leaves with its last card, and an epic has none", async () => {
  await card({ project: "Website" });
  assert.deepEqual(await t.readProjects(), ["Website"]);
  assert.deepEqual(await t.readProjects(1), []);
  await t.deleteTask(1);
  assert.deepEqual(await query`select * from card_projects`, []);
  const view = await dialog({ task: null });
  view.project.set_value("Website");
  press(view.render(cx), "kind-epic", cx);
  assert.equal(find(view.render(cx), "task-project"), null);
  assert.equal(view.values().project, "");
});
