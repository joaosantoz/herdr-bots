import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { compareConversations, isUnread } = await import(base + "conversations.js");
const { createBot } = await import(base + "create.js");
const { chatDraft, readDraft, saveDraft } = await import(base + "drafts.js");
const { eventTitle } = await import(base + "direct-messages.js");
const { setAside } = await import(base + "former-bots.js");
const { BotsChat } = await import(base + "chat.js");
const { ManagerDialog } = await import(base + "manager.js");
const { messageCard } = await import(base + "message-card.js");
const { inShownOrder, isUsedName, shownName } = await import(base + "names.js");
const { conversationFor, roomFor, roomItems, stateFor } = await import(base + "phone-views.js");
const { loadProfiles, readDescribed } = await import(base + "profiles.js");
const { quoteInField } = await import(base + "quote-view.js");
const { RoomChat } = await import(base + "room.js");
const { describeChange } = await import(base + "task-history.js");
const { historySection } = await import(base + "task-history-view.js");
const { teamNames } = await import(base + "manager.js");
const { directReports } = await import(base + "delegations.js");
const { pinButton } = await import(base + "pins.js");
const { problemWithPlan, readPlan } = await import(base + "plan.js");
const { problemWithResult } = await import(base + "task-result.js");
const { BotsList } = await import(base + "list.js");

const folder = (name) => `${world.home}/botz/${name}`;
const name = (bot, shown, state = "current") => query`insert into bot_names (name, bot, state) values (${shown}, ${bot}, ${state})`;
const written = (element) => texts(element).join(" ");
const cx = { notify() {}, stop_propagation() {}, spawn() {}, timer: { every() {} } };

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  ["ana", "bot-resources", "caio"].forEach((bot) => mkdirSync(folder(bot), { recursive: true }));
  Object.assign(world, {
    shared: { "bots.agents": { ana: "claude", "bot-resources": "claude", caio: "claude" }, "bots.selected": "ana" },
    bots: { ana: "idle", "bot-resources": "blocked" },
    hc: [],
    notified: [],
    props: { botsRoot: "~/botz" },
    window: { visible: true },
  });
  await name("bot-resources", "poppy");
  await loadProfiles();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a bot with a name shows it, and one without shows its folder", () => {
  assert.deepEqual(["bot-resources", "ana", "", "constructor"].map(shownName), ["poppy", "ana", "", "constructor"]);
  assert.equal(readDescribed("bot-resources").name, "bot-resources");
});

test("the name comes in the query that reads the profiles, without another one", async () => {
  world.programs = [];
  await loadProfiles();
  assert.equal(world.programs.filter(([program]) => program === "sqlite3").length, 1);
  world.programs = [];
  shownName("bot-resources");
  written(historySection([{ author_kind: "bot", author: "bot-resources", field: "created", time: new Date().toISOString() }], true, () => {}));
  assert.deepEqual(world.programs, []);
  world.programs = null;
});

test("a folder with the name of a bot wins, whatever its capitals, until it goes away", async () => {
  mkdirSync(folder("Poppy"));
  await loadProfiles();
  assert.equal(shownName("bot-resources"), "bot-resources");
  rmSync(folder("Poppy"), { recursive: true });
  await loadProfiles();
  assert.equal(shownName("bot-resources"), "poppy");
});

test("only the current name is shown, and a bot has one", async () => {
  await query`update bot_names set state = 'old' where bot = 'bot-resources'`;
  await name("bot-resources", "rosa");
  await loadProfiles();
  assert.equal(shownName("bot-resources"), "rosa");
  await assert.rejects(name("bot-resources", "lis"));
  await assert.rejects(name("ana", "POPPY"));
});

test("a used name can't be a new bot, in any capitals, also when its bot was deleted", async () => {
  assert.equal(await createBot("poppy", { agent: "claude" }), "The name poppy was already used by another bot");
  assert.equal(existsSync(folder("poppy")), false);
  await setAside("bot-resources");
  assert.equal(await isUsedName("POPPY"), true);
  assert.equal(await createBot("poppy", { agent: "claude" }), "The name poppy was already used by another bot");
});

test("a new bot in the folder of a deleted one doesn't take its name, which is kept", async () => {
  rmSync(folder("bot-resources"), { recursive: true });
  world.bots = {};
  assert.equal(await createBot("bot-resources", { agent: "claude" }), null);
  assert.equal(shownName("bot-resources"), "bot-resources");
  const [{ data }] = await query`select data from former_bots`;
  assert.equal(JSON.parse(data).name, "poppy");
  assert.deepEqual(await query`select name, bot, state from bot_names`, [{ name: "poppy", bot: "bot-resources", state: "left" }]);
});

test("the alphabetical order uses the shown name, and a room keeps its own", () => {
  const bots = [{ name: "bot-resources" }, { name: "caio" }, { name: "ana" }];
  assert.deepEqual(bots.toSorted(compareConversations).map((bot) => bot.name), ["ana", "caio", "bot-resources"]);
  assert.deepEqual(["bot-resources", "caio"].toSorted(inShownOrder), ["caio", "bot-resources"]);
  assert.deepEqual(teamNames(), ["ana", "bot-resources", "caio"]);
  assert.ok(compareConversations({ name: "bot-resources", room: true }, { name: "caio" }) < 0);
});

test("unread, drafts and selection stay with the folder", () => {
  const conversation = { name: "bot-resources", last: { received: true, time: new Date(5000).toISOString() } };
  assert.equal(isUnread(conversation, { "bot-resources": 1000 }), true);
  assert.equal(isUnread(conversation, { "bot-resources": 9000, poppy: 0 }), false);
  saveDraft(chatDraft("bot-resources"), "later");
  assert.equal(readDraft(chatDraft("bot-resources")), "later");
});

test("the row of the list shows the name and opens the folder", () => {
  const row = BotsList.prototype.row.call({ hovered: null, pinButton() {} }, { name: "bot-resources", status: "idle", bots: [] }, {});
  assert.match(written(row), /poppy/);
  assert.doesNotMatch(written(row), /bot-resources/);
  find(row, "bot-bot-resources").node.calls.find(([key]) => key === "on_click")[1][0]({}, cx);
  assert.equal(world.shared["bots.selected"], "bot-resources");
});

test("the chat, the messages between bots, the quote and the room show the name", () => {
  const button = BotsChat.prototype.profileButton.call({ showProfile: false }, { name: "bot-resources", status: "offline" });
  assert.match(written(button), /poppy/);
  const card = messageCard({ id: "1", time: new Date().toISOString(), from: "bot-resources", to: "ana", text: "Hi" }, false, () => {});
  assert.match(written(card), /poppy → ana/);
  assert.match(written(quoteInField({ author: "bot-resources", text: "Hi" }, () => {})), /Reply to poppy/);
  const room = Object.assign(Object.create(RoomChat.prototype), { name: "plans", avatarOf: () => null });
  assert.match(written(room.content({ id: 1, sender: "bot-resources", text: "I wrote bot-resources", time: new Date().toISOString() })), /poppy .*I wrote bot-resources/);
});

test("a step with the address of a bot shows the name, and other titles don't change", () => {
  assert.equal(eventTitle({ title: "Message from t12 bot-resources", message: { from: "t12 bot-resources" } }), "Message from t12 poppy");
  assert.equal(eventTitle({ title: "Read bot-resources" }), "Read bot-resources");
});

test("an old card shows the name of today, also when the bot of the card changed", () => {
  const by = { author_kind: "bot", author: "bot-resources" };
  assert.equal(describeChange([{ ...by, field: "created" }]), "poppy created it");
  assert.equal(describeChange([{ ...by, field: "bot", previous: "bot-resources", value: "ana" }]), "poppy changed the bot from poppy to ana");
  assert.equal(describeChange([{ ...by, field: "title", previous: "bot-resources", value: "ana" }]), "poppy changed the title from bot-resources to ana");
  assert.equal(describeChange([{ author_kind: "app", author: "", field: "sent", value: "bot-resources" }]), "The app sent it to poppy");
});

test("the choice of a manager shows the name", () => {
  world.props = { botsRoot: "~/botz", bot: "ana" };
  assert.match(written(new ManagerDialog().render()), /ana reports to .*caio poppy/);
});

test("the phone gets the folder to send to and the name to show", () => {
  const bot = (folder) => ({ name: folder, status: "idle", action: null, last: null });
  const state = stateFor({ bots: [bot("bot-resources"), bot("ana")], rooms: [{ name: "plans", room: true, bots: [{ ...bot("bot-resources"), status: "blocked" }], last: null }], waiting: [] });
  assert.deepEqual(state.bots.map(({ name, title }) => [name, title]), [["ana", "ana"], ["bot-resources", "poppy"]]);
  assert.deepEqual([state.rooms[0].name, state.rooms[0].members, state.rooms[0].needs], ["plans", ["bot-resources"], "poppy needs you"]);
  const [item] = roomItems([{ id: 1, sender: "bot-resources", text: "Hi", time: "", quote: { author: "bot-resources", text: "x" } }]);
  assert.deepEqual([item.sender, item.quote.author], ["poppy", "poppy"]);
  assert.match(roomFor([], [{ bot: "bot-resources", state: "failed" }], []).activity[0].text, /^poppy didn't answer/);
  assert.equal(conversationFor([], [{ id: 1, bot: "bot-resources", text: "Hi", state: "sent" }]).outgoing[0].bot, "bot-resources");
});

test("with the database locked, creating a bot says why and touches no folder", async () => {
  world.beforeExec = (sql) => {
    if (sql.includes("from bot_names where name")) throw new Error("database is locked");
  };
  try {
    assert.match(await createBot("ana", { agent: "claude" }), /^Couldn't check the name: .*database is locked/);
    assert.match(await createBot("lia", { agent: "claude" }), /^Couldn't check the name: .*database is locked/);
  } finally {
    world.beforeExec = null;
  }
  assert.deepEqual([existsSync(folder("ana")), existsSync(folder("lia"))], [true, false]);
});

test("a folder that can't be read keeps the names in memory", async () => {
  chmodSync(`${world.home}/botz`, 0o300);
  try {
    await loadProfiles();
    assert.equal(shownName("bot-resources"), "poppy");
  } finally {
    chmodSync(`${world.home}/botz`, 0o700);
  }
});

test("a name can differ from the folder of its own bot only by capitals", async () => {
  await name("ana", "Ana");
  await loadProfiles();
  assert.equal(shownName("ana"), "Ana");
});

test("what is saved for a bot has its folder, and the plan on the screen has the name", () => {
  const plan = [{ bot: "caio", title: "Read", details: "" }];
  assert.equal(problemWithResult("bot-resources", "missing"), "bot-resources stopped without saying if it is done");
  assert.equal(readPlan("no plan", "bot-resources", []).problem, "bot-resources didn't answer with a valid plan");
  assert.equal(problemWithPlan(plan, "bot-resources", ["bot-resources"]), "caio doesn't report to bot-resources");
  assert.equal(problemWithPlan(plan, "bot-resources", ["bot-resources"], shownName), "caio doesn't report to poppy");
});

test("a manager gets the team in the order of the folders", async () => {
  await query`insert into bot_profiles (bot, reports_to) values ('bot-resources', 'ana'), ('caio', 'ana')`;
  await loadProfiles();
  assert.deepEqual(directReports("ana"), ["bot-resources", "caio"]);
});

test("the pin and a message sent to a bot show the name", () => {
  assert.equal(eventTitle({ title: "Message to bot-resources" }), "Message to poppy");
  const label = pinButton("pin", { name: "bot-resources" }, { size: 12 }).node.calls.find(([key]) => key === "accessibility_label");
  assert.equal(label[1][0], "Pin poppy");
});
