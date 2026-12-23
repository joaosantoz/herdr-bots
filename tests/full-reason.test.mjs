import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { card, cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { default: Bots } = await import(base + "main.js");
const { TaskDialog } = await import(base + "task-dialog.js");
const { claimRun, failRun, leaveUnfinished, markSent, startTask } = await import(base + "tasks.js");

const fourLines = "The first line says what failed, and it is long enough to need more than one line\nsecond line\n  third * line\nfourth line";

beforeEach(prepare);
afterEach(settle);
after(cleanUp);

function openPart(props) {
  world.props = props;
  const mod = new Bots();
  mod.init({}, cx);
  return mod.render(cx);
}

const noticeOf = (values) => openPart({ title: "Couldn't start writer", body: fourLines, level: "error", overlay: "n", ...values });
const callsOf = (element, name) => element.node.calls.filter(([key]) => key === name).map(([, values]) => values);

test("an error notice shows the start of all the lines of the reason, with an ellipsis when it is cut", () => {
  const [title, reason] = texts(noticeOf());
  assert.equal(title, "Couldn't start writer");
  assert.match(reason, /^The first line says .* more than one line sec.*…$/);
  assert.deepEqual(texts(noticeOf({ body: "One line" })), ["Couldn't start writer", "One line"]);
  assert.match(texts(noticeOf({ body: "x".repeat(500) }))[1], /^x{90}…$/);
  assert.match(texts(noticeOf({ body: "W".repeat(60) }))[1], /^W{45}…$/);
  assert.deepEqual(texts(noticeOf({ body: undefined })), ["Couldn't start writer"]);
});

test("a notice that isn't an error shows its first line, and a click only closes it", () => {
  const notice = noticeOf({ level: "info" });
  assert.deepEqual(texts(notice)[1], fourLines.split("\n")[0]);
  press(notice, "notice", cx);
  assert.deepEqual([world.opened, world.closed], [[], ["n"]]);
});

test("a click on an error notice opens its whole reason, and Close leaves", () => {
  press(noticeOf(), "notice", cx);
  assert.deepEqual(world.closed, ["n"]);
  assert.equal(world.opened.length, 1);
  const { mod, kind, props } = world.opened[0];
  assert.deepEqual([mod, kind], ["bots", "dialog"]);
  const dialog = openPart({ ...props, overlay: "d" });
  const [title, reason] = texts(dialog);
  assert.equal(title, "Couldn't start writer");
  assert.equal(reason.replaceAll("\\\n", "\n").replaceAll("\u00a0", " ").replace(/\\(.)/g, "$1"), fourLines);
  assert.deepEqual(callsOf(find(dialog, "reason-text"), "overflow_y_scroll").length, 1);
  press(dialog, "close-reason", cx);
  assert.deepEqual(world.closed, ["n", "d"]);
});

test("a click on an error notice with an action still does the action", () => {
  press(noticeOf({ action: { name: "layout.show", args: { id: "panel" } } }), "notice", cx);
  assert.deepEqual([world.opened, world.closed], [[], ["n"]]);
});

async function openCard(id) {
  world.props = { botsRoot: "~/botz", overlay: "o", task: id };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  return dialog.render(cx);
}

async function begin() {
  await card();
  await startTask(1, "todo");
  const [run] = await query`select id, bot from task_runs`;
  await claimRun(run);
  await markSent(run.id);
  return run.id;
}

const reasonIn = (drawn) => texts(find(drawn, "task-reason") ?? undefined);

test("a failed card shows its whole reason when it opens", async () => {
  await failRun(await begin(), fourLines);
  assert.deepEqual(reasonIn(await openCard(1)), [fourLines]);
});

test("a card that ended without its result shows the whole reason once, above the answer", async () => {
  await leaveUnfinished(await begin(), "Half of the work", fourLines);
  const drawn = await openCard(1);
  assert.deepEqual(reasonIn(drawn), [fourLines]);
  assert.equal(texts(drawn).filter((text) => text === fourLines).length, 1);
  assert.ok(texts(drawn).includes("Half of the work"));
});

test("a card without a problem, and a new one, show no reason", async () => {
  await begin();
  world.bots.writer = "working";
  assert.deepEqual(reasonIn(await openCard(1)), []);
  assert.deepEqual(reasonIn(await openCard(null)), []);
});
