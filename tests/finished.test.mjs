import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare } from "./support/command.mjs";
import { rest } from "./support/rest.mjs";
const { world } = await import("herdr");
const { press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { Inbox } = await import(base + "inbox.js");
const { Questions } = await import(base + "questions.js");
const { openTask } = await import(base + "board.js");
const { query } = await import(base + "database.js");

const host = { ...cx, notify() {}, timer: { every() {}, after() {} } };
const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const marks = () => world.shared["bots.finished"];
let inbox;

async function finish(id, time, reply = "Done, see **the notes**.\n\n![shot](a.png)", parent = false) {
  await query`insert into tasks (id, title, details, bot, state) values (${id}, ${`Card ${id}`}, '', 'writer', 'done') on conflict (id) do nothing`;
  await query`insert into task_runs (task, bot, state, comment, reply, ended_at) values (${id}, 'writer', 'answered', '', ${reply}, ${time})`;
}

async function draw() {
  inbox.waiting.version = null;
  inbox.render(host);
  await rest();
  return inbox.render(host);
}

const titles = (drawn) => texts(drawn).filter((text) => /^Card \d+$/.test(text));

beforeEach(async () => {
  await prepare();
  inbox = new Inbox();
  inbox.init(host, new Questions());
  await draw();
});
after(cleanUp);

test("a finished card is listed with its bot and a one line result, and cards done before are not", async () => {
  await finish(1, at(-3600));
  await finish(2, at(60));
  const drawn = await draw();
  assert.deepEqual(titles(drawn), ["Card 2"]);
  assert.ok(texts(drawn).includes("Finished"));
  assert.ok(texts(drawn).some((text) => text.startsWith("Done, see the notes.") && !text.includes("\n") && !text.includes("**") && !text.includes("a.png")));
  assert.equal(inbox.waiting.items().length, 0);
});

test("with nothing finished the Inbox is as before", async () => {
  const drawn = await draw();
  assert.ok(texts(drawn).includes("Nothing waits for you"));
  assert.ok(!texts(drawn).includes("Finished"));
});

test("opening a card takes it off, also after the app opens again, and it is back when it finishes again", async () => {
  await finish(1, at(-1));
  marks().from = at(-10);
  openTask(1);
  assert.deepEqual(titles(await draw()), []);
  inbox = new Inbox();
  inbox.init(host, new Questions());
  assert.deepEqual(titles(await draw()), []);
  await finish(1, at(60));
  assert.deepEqual(titles(await draw()), ["Card 1"]);
});

test("Clear takes away only what was listed, also with two cards at the same time, and changes no card", async () => {
  const time = at(60);
  await finish(1, at(30));
  await finish(2, time);
  const drawn = await draw();
  await finish(3, time);
  await finish(4, at(45));
  press(drawn, "clear-finished", host);
  assert.deepEqual(titles(await draw()), ["Card 3"]);
  assert.equal((await query`select count(*) as done from tasks where state = 'done'`)[0].done, 4);
});

test("marks of cards that are no longer done are dropped, and a failed reading drops none", async () => {
  await finish(1, at(60));
  await draw();
  openTask(1);
  openTask(99);
  await draw();
  assert.deepEqual(Object.keys(marks().seen), ["1"]);
  world.programs = { push: () => { throw new Error("forced"); } };
  await draw();
  world.programs = null;
  assert.match(inbox.waiting.error, /Couldn't read/);
  assert.deepEqual(Object.keys(marks().seen), ["1"]);
  await query`delete from task_runs where task = 1`;
  await query`delete from tasks where id = 1`;
  await draw();
  assert.deepEqual(marks().seen, {});
});

test("drawing writes nothing when nothing changed", async () => {
  await finish(1, at(60));
  await draw();
  const before = marks();
  await draw();
  assert.equal(marks(), before);
});

test("a task of an epic is not listed", async () => {
  await finish(1, at(60));
  await finish(2, at(60));
  await query`insert into task_runs (id, task, bot, state, comment) values (100, 1, 'writer', 'delegated', '')`;
  await query`insert into delegations (id, task, state) values (1, 1, 'working')`;
  await query`insert into subtasks (task, delegation, position) values (2, 1, 0)`;
  await finish(1, at(90));
  assert.deepEqual(titles(await draw()), ["Card 1"]);
});

test("what waits for the user stays above 100 finished cards", async () => {
  for (let id = 1; id <= 100; id += 1) await finish(id, at(id));
  await query`insert into tasks (id, title, details, bot, state) values (200, 'Card 200', '', 'writer', 'doing')`;
  await query`insert into task_runs (task, bot, state, comment, problem, ended_at) values (200, 'writer', 'failed', '', 'stopped', ${at(0)})`;
  const drawn = titles(await draw());
  assert.equal(drawn[0], "Card 200");
  assert.ok(drawn.length < 40);
});
