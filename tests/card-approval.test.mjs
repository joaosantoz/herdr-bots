import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { as, card, cleanUp, cx, lines, prepare, read, refused, settle, total } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { allow, permissionChoices, refuse } = await import(base + "permissions.js");
const { approvalOf } = await import(base + "card-approval.js");
const { readHistory } = await import(base + "task-history.js");
const { TaskDialog } = await import(base + "task-dialog.js");

beforeEach(async () => {
  await prepare();
  await allow("reviewer", "board");
});
after(cleanUp);

const create = (caller, ...more) => as(caller, ["create", "--title", "Fix it", "--bot", "writer", ...more]);
const approve = async (caller, ...more) => as(caller, ["approve", "1", ...(await read(1)), ...more]);
const unapprove = async (caller, reason = "Wrong card") => as(caller, ["unapprove", "1", ...(await read(1)), "--reason", reason]);
const edit = async (caller, ...more) => as(caller, ["edit", "1", ...(await read(1)), ...more]);
const shown = async () => (await as("writer", ["show", "1"])).stdout;
const approvalNow = async () => approvalOf(await readHistory(1));

async function dialog(id = 1) {
  world.props = { ...world.props, part: "task", task: id };
  const view = new TaskDialog();
  view.init(cx);
  await settle();
  return view;
}

async function pressed(view, id) {
  press(view.render(cx), id, cx);
  await settle();
}

const drawn = (view) => texts(view.render(cx)).join("\n");

test("a card that the user creates is born approved, and one of a bot or an epic is not", async () => {
  await card();
  assert.deepEqual(await lines(1), ["You created it", "You approved it"]);
  assert.match(await shown(), /\nApproved: by the user, on \d{4}-\d\d-\d\d \d\d:\d\d\n/);
  await card({ is_epic: true });
  assert.deepEqual(await lines(2), ["You created it"]);
  await create("planner");
  assert.match((await as("writer", ["show", "3"])).stdout, /\nApproved: no\n/);
});

test("the user approves a card in its window, and takes it back", async () => {
  await create("planner");
  const view = await dialog();
  await pressed(view, "approve-task");
  assert.match(drawn(view), /Approved by you on /);
  assert.equal(find(view.render(cx), "approve-task"), null);
  await pressed(view, "take-back-approval");
  assert.equal(await approvalNow(), null);
  assert.deepEqual((await lines(1)).slice(1), ["You approved it", "You took back the approval"]);
});

test("the user can't approve a text that changed while the window was open", async () => {
  await create("planner");
  const view = await dialog();
  await edit("planner", "--details", "Something else");
  await pressed(view, "approve-task");
  assert.equal(await approvalNow(), null);
  assert.match(drawn(view), /Something else[^]*The card changed, and now you see the new text/);
  await pressed(view, "approve-task");
  assert.ok(await approvalNow());
  assert.doesNotMatch(drawn(view), /The card changed/);
});

test("the user can't approve an old text that a bot changed between the readings of the window", async () => {
  for (const field of ["--title", "--details", "--done-when"]) {
    await prepare();
    await create("planner");
    const old = await t.readTask(1);
    world.beforeExec = async (sql) => {
      if (!sql.includes("select author_kind, author, field")) return;
      world.beforeExec = null;
      await edit("planner", field, "Something else");
    };
    const view = await dialog();
    assert.deepEqual(view.task, old);
    assert.ok(view.history.some((change) => change.author === "planner" && change.field !== "created"));
    await pressed(view, "approve-task");
    assert.equal(await approvalNow(), null, field);
    assert.match(drawn(view), /The card changed, and now you see the new text/);
  }
});

test("a bot approves the idea of another bot, with the reason", async () => {
  await create("planner");
  assert.equal((await approve("reviewer", "--reason", "It is small")).stdout, "Card 1 is approved. Its version is now 2.\n");
  assert.equal((await lines(1)).at(-1), "reviewer approved it: It is small");
  assert.match(await shown(), /\nApproved: by reviewer, a bot, on [\d: -]+: It is small\n[\s\S]*reviewer, a bot, approved it: It is small\n/);
  assert.match((await approve("planner", "--reason", "Me too", "--idea-of", "writer")).stdout, /already approved\. Nothing was changed/);
  assert.match(drawn(await dialog()), /Approved by reviewer on .*: It is small/);
});

test("a bot that created the card says whose idea it is, and never approves its own", async () => {
  await create("planner");
  const before = await total();
  await refused(await approve("planner", "--reason", "Good"), "You created card 1. Say whose idea it is, with --idea-of. If it is yours, another bot or the user has to approve it.", before);
  await refused(await approve("planner", "--reason", "Good", "--idea-of", "planner"), "Card 1 is your idea, so another bot or the user has to approve it.", before);
  await refused(await approve("planner", "--reason", "Good", "--idea-of", "nobody"), "There is no bot named nobody. Nothing was changed.", before);
  assert.equal((await approve("planner", "--reason", "Good", "--idea-of", "reviewer")).code, 0);
  assert.deepEqual((await lines(1)).slice(1), ["planner said that the idea came from reviewer", "planner approved it: Good"]);
  await unapprove("planner");
  await refused(await approve("reviewer", "--reason", "Mine", "--idea-of", "writer"), "Card 1 is your idea, so another bot or the user has to approve it.", await total());
});

test("only a board owner approves or takes back, also on its own card", async () => {
  await create("planner");
  const before = await total();
  await refused(await approve("writer", "--reason", "Good"), "Only a board owner can approve a card. Comment on the card to ask.", before);
  await refused(await unapprove("writer"), "Only a board owner can take back an approval. Comment on the card to ask.", before);
});

test("the approval that the user gave in a chat needs its own permission and the words", async () => {
  await create("planner");
  const words = ["--user", "--reason", "Pode fazer, 24/12"];
  await refused(await approve("planner", ...words), "planner can't record the approval of the user. Only the user can allow it, in the profile of planner.", await total());
  await allow("planner", "approval");
  assert.equal((await approve("planner", "--user")).code, 2);
  assert.equal((await approve("planner", ...words)).stdout, "Card 1 is approved by the user. Its version is now 2.\n");
  assert.equal((await lines(1)).at(-1), "planner recorded your approval: Pode fazer, 24/12");
  assert.match(await shown(), /\nApproved: by the user, on [\d: -]+, recorded by planner, a bot: Pode fazer, 24\/12\n/);
  assert.match(drawn(await dialog()), /Approved by you on .*, recorded by planner: Pode fazer/);
  await refuse("planner", "approval");
  await edit("reviewer", "--title", "Other");
  await refused(await approve("planner", ...words), "planner can't record the approval of the user. Only the user can allow it, in the profile of planner.", await total());
  assert.ok(permissionChoices.some(({ id }) => id === "approval"));
});

test("a bot takes back the approval of a bot, but never the one of the user", async () => {
  await create("planner");
  await approve("reviewer", "--reason", "Good");
  assert.equal((await unapprove("planner", "Too early")).stdout, "Card 1 is no longer approved. Its version is now 3.\n");
  assert.equal((await lines(1)).at(-1), "planner took back the approval: Too early");
  assert.match((await unapprove("planner")).stdout, /is not approved\. Nothing was changed/);
  await allow("planner", "approval");
  await approve("planner", "--user", "--reason", "ok");
  await refused(await unapprove("planner"), "The user approved card 1. Only the user can take that back. Comment on the card to ask.", await total());
});

test("a bot doesn't approve again what the user took back, and can record a new yes of the user", async () => {
  await create("planner");
  await approve("reviewer", "--reason", "Good");
  await t.takeBackApproval(1);
  await refused(await approve("reviewer", "--reason", "Good"), "The user took back the approval of card 1. Only the user can approve it now. Comment on the card to ask.", await total());
  await allow("planner", "approval");
  assert.equal((await approve("planner", "--user", "--reason", "Agora sim")).code, 0);
});

test("the approval stays when a bot changes the text, and the card says what changed", async () => {
  await create("planner");
  await approve("reviewer", "--reason", "Good");
  await edit("planner", "--details", "More", "--priority", "high");
  await edit("reviewer", "--done-when", "It opens");
  assert.match(await shown(), /\nChanged after the approval: details by planner, Done when by reviewer\n/);
  const view = await dialog();
  assert.match(drawn(view), /After the approval, planner changed the details, and reviewer changed the Done when/);
  await pressed(view, "approve-task");
  assert.doesNotMatch(drawn(view), /After the approval/);
  assert.doesNotMatch(await shown(), /Changed after/);
});

test("what the user changes after approving is not a warning, and a change of a bot is", async () => {
  await card();
  await t.changeTask(1, { details: "by the user" });
  assert.doesNotMatch(await shown(), /Changed after/);
  assert.equal(find((await dialog()).render(cx), "approve-task"), null);
  await edit("planner", "--title", "By a bot");
  assert.match(await shown(), /\nChanged after the approval: title by planner\n/);
  assert.ok(find((await dialog()).render(cx), "approve-task"));
});

test("an approval needs the version that was read, and epics have none", async () => {
  await create("planner");
  const old = await read(1);
  await edit("planner", "--title", "Other");
  const before = await total();
  assert.match((await as("reviewer", ["approve", "1", ...old, "--reason", "Good"])).stderr, /changed after you read it/);
  assert.equal((await as("reviewer", ["approve", "1", ...(await read(1))])).code, 2);
  assert.equal((await approve("reviewer", "--reason", "x", "--user", "--idea-of", "writer")).code, 2);
  assert.equal(await total(), before);
});

test("the list filters by what is approved", async () => {
  await create("planner");
  await card({ title: "Mine", type: "bug" });
  const list = async (...args) => (await as("writer", ["list", ...args])).stdout.trim().split("\n").map((line) => line.replace(/ +/g, " "));
  assert.deepEqual(await list(), ["1 Backlog writer Fix it", "2 To do writer Mine [Bug]"]);
  assert.deepEqual(await list("--approved", "yes"), ["2 To do writer Mine [Bug]"]);
  await card({ title: "Epic", is_epic: true });
  assert.deepEqual(await list("--approved", "no"), ["1 Backlog writer Fix it"]);
  assert.equal((await list()).length, 3);
  assert.equal((await as("writer", ["list", "--approved", "maybe"])).code, 2);
});

test("the board reads only the start of Done when, and the open card reads all of it", async () => {
  await card({ done_when: "x".repeat(3000) });
  const [listed] = await t.readTasks();
  assert.equal(listed.done_when.length, 400);
  assert.equal((await t.readTask(1)).done_when.length, 3000);
});

test("a deleted card leaves no approval", async () => {
  await card();
  await t.deleteTask(1);
  assert.deepEqual(await query`select * from task_changes where task = 1`, []);
});
