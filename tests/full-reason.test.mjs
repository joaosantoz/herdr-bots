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
  assert.deepEqual(texts(noticeOf({ body: undefined })), ["Couldn't start writer"]);
});

const realWidths = { 0: 8.2, n: 6.93, _: 6.93, x: 6.93, W: 11.23, i: 2.7, "/": 5.12, "Ã": 8.02 };
for (const [letter, width] of Object.entries(realWidths)) {
  test(`a huge word of ${letter} fits in the two lines of the notice, with its ellipsis`, () => {
    const [, reason] = texts(noticeOf({ body: letter.repeat(500) }));
    assert.ok(reason.endsWith("…"));
    const inFirstLine = Math.floor(282 / width);
    assert.ok((reason.length - 1 - inFirstLine) * width + 6.93 <= 282, `${reason.length} letters`);
  });
}

test("a reason with emoji fills the two lines before it is cut", () => {
  const [, reason] = texts(noticeOf({ body: "😀".repeat(100) }));
  assert.match(reason, /^(😀)+…$/u);
  assert.equal([...reason].length - 1, Math.floor(282 / 12.6) + Math.floor((282 - 7) / 12.6));
});

test("a long word that goes to the second line leaves less room there", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const [, reason] = texts(noticeOf({ body: `Couldn't resume conversation ${id}: the file of the conversation is gone` }));
  assert.match(reason, /^Couldn't resume conversation 550e8400-e29b.*…$/);
  assert.ok(reason.length < `Couldn't resume conversation ${id}: the`.length);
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

const writtenAs = (reason) => texts(openPart({ part: "reason", title: "Failed", reason, overlay: "d" }))[1];

test("the window shows the signs of Markdown as they are", () => {
  assert.equal(writtenAs("# a *b* _c_ `d` [e](f) <g> 1. ~h~ | \\"), "\\# a \\*b\\* \\_c\\_ \\`d\\` \\[e\\]\\(f\\) \\<g\\> 1\\. \\~h\\~ \\| \\\\");
});

test("the window keeps the tabs at the start of a line, and a Windows line is one line", () => {
  const space = "\u00a0";
  assert.equal(writtenAs("a\n\tb\n\t  c"), `a\\\n${space.repeat(4)}b\\\n${space.repeat(6)}c`);
  assert.equal(writtenAs("a\r\nb\r\n\r\nc"), `a\\\nb\\\n${space}\\\nc`);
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

test("an answer that isn't finished keeps its problem after the card moves, and when the bot no longer exists", async () => {
  await leaveUnfinished(await begin(), "Half of the work", "PROBLEM");
  delete world.shared["bots.agents"].writer;
  assert.deepEqual(reasonIn(await openCard(1)), ["writer no longer exists\nPROBLEM"]);
  for (const state of ["done", "todo", "backlog"]) {
    await query`update tasks set state = ${state} where id = 1`;
    assert.deepEqual(reasonIn(await openCard(1)), ["PROBLEM"], state);
  }
});

test("an open card of a deleted bot says it once, at the top, and still asks for another bot", async () => {
  await failRun(await begin(), "It stopped");
  delete world.shared["bots.agents"].writer;
  const about = (drawn) => texts(drawn).filter((text) => /no longer exists|Choose another/.test(text));
  const drawn = await openCard(1);
  assert.deepEqual(about(drawn), ["writer no longer exists"]);
  assert.ok(find(drawn, "choose-bot"));
  await query`update tasks set state = 'done' where id = 1`;
  const dialog = new TaskDialog();
  world.props = { botsRoot: "~/botz", overlay: "o", task: 1, edit: true };
  dialog.init(cx);
  await settle();
  assert.deepEqual(about(dialog.render(cx)), ["writer no longer exists. Choose another bot."]);
});

test("a card without a problem, and a new one, show no reason", async () => {
  await begin();
  world.bots.writer = "working";
  assert.deepEqual(reasonIn(await openCard(1)), []);
  assert.deepEqual(reasonIn(await openCard(null)), []);
});

test("a failed card opens to be read, with its state, details, a working Try again, and Edit", async () => {
  await failRun(await begin(), "It stopped");
  world.props = { botsRoot: "~/botz", overlay: "o", task: 1 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  const drawn = dialog.render(cx);
  assert.equal(find(drawn, "save-task"), null);
  assert.match(texts(find(drawn, "task-state")).join(""), /writer/);
  assert.ok(find(drawn, "edit-task"));
  press(drawn, "start", cx);
  await settle();
  assert.equal((await query`select state from task_runs order by id desc limit 1`)[0].state, "waiting");
});

test("a card in progress opens with Stop", async () => {
  await begin();
  world.bots.writer = "working";
  assert.ok(find(await openCard(1), "stop"));
});

test("a button of the card window that leaves for a terminal closes the window", async () => {
  await begin();
  world.props = { botsRoot: "~/botz", overlay: "o", task: 1 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  let pressed = false;
  await dialog.windowAction({ id: "open-terminal", press: () => (pressed = true) }).press(cx);
  assert.deepEqual([pressed, world.closed], [true, ["o"]]);
});

async function reading() {
  world.props = { botsRoot: "~/botz", overlay: "o", task: 1 };
  const dialog = new TaskDialog();
  dialog.init(cx);
  await settle();
  return dialog;
}

test("a comment that wasn't sent stays in sight after the card moves", async () => {
  await leaveUnfinished(await begin(), "Half of the work", "PROBLEM");
  await query`update tasks set state = 'done' where id = 1`;
  const dialog = await reading();
  dialog.comment.set_value("change the end");
  dialog.edited(cx);
  await query`update tasks set state = 'todo' where id = 1`;
  await query`delete from task_runs`;
  const next = await reading();
  assert.equal(next.editing, false);
  assert.equal(next.comment.value(), "change the end");
  assert.ok(find(next.render(cx), "send"));
});

const { saveDraft } = await import(base + "drafts.js");

test("an edit that wasn't saved is told in the reading of a card that started meanwhile", async () => {
  saveDraft("card 1", null);
  await card();
  const dialog = await reading();
  press(dialog.render(cx), "edit-task", cx);
  dialog.details.set_value("mine");
  dialog.edited(cx);
  await startTask(1, "todo");
  const [run] = await query`select id, bot from task_runs`;
  await claimRun(run);
  await markSent(run.id);
  const next = await reading();
  assert.equal(next.editing, false);
  assert.ok(texts(next.render(cx)).includes("The text you didn't save is back. Press Edit to see it."));
});

test("Edit fills the form with what is saved now, and keeps what was typed", async () => {
  saveDraft("card 1", null);
  await card();
  const dialog = await reading();
  dialog.title.set_value("mine");
  await query`update tasks set title = 'theirs', details = 'new details' where id = 1`;
  await dialog.read();
  press(dialog.render(cx), "edit-task", cx);
  assert.deepEqual([dialog.title.value(), dialog.details.value()], ["mine", "new details"]);
  assert.deepEqual(Object.keys(dialog.changed(dialog.values())), ["title"]);
});

async function epic() {
  await card();
  await query`insert into epics (task) values (1)`;
}

test("an epic keeps a comment that wasn't sent in sight after it moves", async () => {
  saveDraft("card 1", null);
  await epic();
  await query`update tasks set state = 'done' where id = 1`;
  const dialog = await reading();
  dialog.comment.set_value("change the end");
  dialog.edited(cx);
  await query`update tasks set state = 'todo' where id = 1`;
  const next = await reading();
  assert.equal(next.comment.value(), "change the end");
  assert.ok(find(next.render(cx), "send"));
});

test("an epic tells that an edit that wasn't saved is back when the bot has it", async () => {
  saveDraft("card 1", null);
  await epic();
  const dialog = await reading();
  press(dialog.render(cx), "edit-task", cx);
  dialog.details.set_value("mine");
  dialog.edited(cx);
  await startTask(1, "todo");
  const [run] = await query`select id, bot from task_runs`;
  await claimRun(run);
  await markSent(run.id);
  const next = await reading();
  assert.equal(next.editing, false);
  assert.ok(texts(next.render(cx)).includes("The text you didn't save is back. Press Edit to see it."));
});
