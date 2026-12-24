import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { categoriesOfOthers, categoryFrom, longestCategory } = await import(base + "categories.js");
const { compareConversations } = await import(base + "conversations.js");
const { Board } = await import(base + "board.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { announce } = await import(base + "tasks.js");
const { createBot } = await import(base + "create.js");
const { describedBot } = await import(base + "description.js");
const { Groups, groupsOf } = await import(base + "groups.js");
const { BotsList } = await import(base + "list.js");
const { ProfileView } = await import(base + "profile.js");
const { loadProfiles, readDescribed, readProfile, saveProfile } = await import(base + "profiles.js");

const pending = [];
const cx = {
  notify() {},
  stop_propagation() {},
  spawn(work) {
    pending.push(work(cx));
  },
  timer: { every() {} },
};
const settle = async () => {
  while (pending.length) await pending.shift();
};
const names = ["ana", "bia", "caio", "davi"];
const at = (second) => new Date(1e12 + second * 1000).toISOString();
const reply = (second, text = "hi") => ({ kind: "reply", text, time: at(second) });

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  names.forEach((name) => mkdirSync(`${world.home}/botz/${name}`, { recursive: true }));
  Object.assign(world, {
    shared: { "bots.agents": Object.fromEntries(names.map((name) => [name, "claude"])), "bots.selected": "davi" },
    bots: Object.fromEntries(names.map((name) => [name, "idle"])),
    hc: [],
    onHc: null,
    window: { visible: true },
    props: { botsRoot: "~/botz" },
  });
  await loadProfiles();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

function openList() {
  const quiet = { follow() {}, items: () => [] };
  const list = Object.assign(new BotsList(), {
    names,
    listed: true,
    last: { ana: reply(1), bia: reply(2), caio: reply(3), davi: reply(4) },
    rooms: [{ name: "plans", members: ["ana", "bia"], last: { sender: "ana", text: "x", time: at(0) } }],
    version: 0,
    error: null,
    width: 264,
    waiting: { ...quiet, isCalled: () => false },
    changes: quiet,
    results: { isActive: () => false, render: () => [] },
    hovered: null,
    typed: "",
  });
  list.search = { value: () => list.typed };
  const ids = (element) => {
    const { calls = [], kids = [] } = element?.node ?? {};
    return [...calls.filter(([key]) => key === "id").map(([, [id]]) => id), ...kids.flatMap(ids)];
  };
  const drawn = () => find(list.render(cx), "bots");
  return { list, drawn, rows: () => ids(drawn()).filter((id) => /^(bot|room|group)-/.test(id)), ids: () => ids(drawn()), press: (id) => press(drawn(), id, cx) };
}

const inEngineering = (...bots) => Promise.all(bots.map((name) => saveProfile(name, { category: "Engineering" })));

test("two bots with a category appear together with the tag, after the rooms and before the others", async () => {
  await saveProfile("ana", { category: "Engineering" });
  await saveProfile("caio", { category: "Engineering" });
  await saveProfile("bia", { category: "Design" });
  const { drawn, rows } = openList();
  assert.deepEqual(rows(), ["group-rooms", "room-plans", "group-category-Design", "bot-bia", "group-category-Engineering", "bot-caio", "bot-ana", "group-others", "bot-davi"]);
  assert.deepEqual(texts(find(drawn(), "category-of-ana")), ["Engineering"]);
  assert.equal(find(drawn(), "category-of-davi"), null);
});

test("a bot of a closed group that asks for a permission is seen at the top, once and with its tag, and goes back", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  list.press("group-category-Engineering");
  const closed = ["group-rooms", "room-plans", "group-category-Engineering", "group-others", "bot-davi", "bot-bia"];
  assert.deepEqual(list.rows(), closed);
  world.bots.ana = "blocked";
  assert.deepEqual(list.rows(), ["bot-ana", "room-plans", "group-category-Engineering", "group-others", "bot-davi", "bot-bia"]);
  assert.ok(list.ids().includes("category-of-ana"));
  world.bots.ana = "idle";
  assert.deepEqual(list.rows(), closed);
});

const lines = (drawn, bot) => find(drawn(), `bot-${bot}`).node.kids.at(-1).node.kids;

test("the tag is on the first line of the row, after the name, and not on the second", async () => {
  const long = "a very long message ".repeat(9);
  await inEngineering("ana", "bia");
  world.shared["bots.pinned"] = ["ana"];
  world.bots.bia = "blocked";
  world.shared["bots.read"] = { ana: 0 };
  const { list, drawn } = openList();
  list.last.ana = reply(9, long);
  for (const bot of ["ana", "bia"]) {
    const [first, second] = lines(drawn, bot);
    assert.ok(find(first, `category-of-${bot}`));
    assert.equal(find(second, `category-of-${bot}`), null);
    assert.ok(texts(first).indexOf(bot) < texts(first).indexOf("Engineering"));
  }
  assert.ok(find(lines(drawn, "bia")[1], "needs-you-bia"));
  assert.ok(find(lines(drawn, "ana")[1], "unread-ana"));
  assert.ok(find(lines(drawn, "ana")[1], "pin-ana"));
  assert.equal(lines(drawn, "davi").length, lines(drawn, "ana").length);
  assert.equal(find(drawn(), "category-of-davi"), null);
});

test("a bot with a category and nothing to say has one line", async () => {
  await inEngineering("ana", "bia");
  const { list, drawn } = openList();
  delete list.last.ana;
  assert.equal(lines(drawn, "ana").length, 1);
});

test("a bot whose category is taken away goes back to the others", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  await saveProfile("ana", { category: "" });
  assert.deepEqual(list.rows().slice(-4), ["group-others", "bot-davi", "bot-bia", "bot-ana"]);
  assert.deepEqual(await query`select * from bot_categories`, [{ bot: "caio", category: "Engineering" }]);
});

test("without categories the list has the order of before, with no titles and no tags, also under the pointer", () => {
  world.shared["bots.pinned"] = ["ana"];
  const list = openList();
  list.list.point(true, cx);
  assert.deepEqual(list.rows(), ["bot-ana", "bot-davi", "bot-caio", "bot-bia", "room-plans"]);
  list.list.last.bia = reply(9);
  assert.deepEqual(list.rows(), ["bot-ana", "bot-bia", "bot-davi", "bot-caio", "room-plans"]);
  assert.ok(!list.ids().some((id) => id.startsWith("category-of-")));
});

test("a group whose bots are all at the top has no title", async () => {
  await inEngineering("ana");
  const list = openList();
  assert.ok(list.rows().includes("group-category-Engineering"));
  world.shared["bots.pinned"] = ["ana"];
  assert.equal(list.rows()[0], "bot-ana");
  assert.ok(!list.rows().includes("group-category-Engineering"));
});

test("closing the group of the open conversation keeps it open, and the title shows it and what is unread", async () => {
  await inEngineering("davi", "ana");
  const list = openList();
  list.rows();
  list.press("group-category-Engineering");
  assert.equal(world.shared["bots.selected"], "davi");
  const title = () => find(list.drawn(), "group-category-Engineering");
  const isMarked = (element) => element.node.calls.some(([key]) => key === "bg");
  assert.ok(isMarked(title()));
  assert.equal(find(title(), "unread-in-category-Engineering"), null);
  list.list.last.ana = reply(9);
  assert.ok(find(title(), "unread-in-category-Engineering"));
  assert.ok(!isMarked(find(list.drawn(), "group-others")));
  assert.deepEqual(world.shared["bots.closedGroups"], ["category-Engineering"]);
  assert.ok(!openList().rows().includes("bot-ana"));
  list.press("group-category-Engineering");
  assert.ok(list.rows().includes("bot-ana"));
  assert.equal(find(title(), "unread-in-category-Engineering"), null);
});

test("the list keeps its order under the pointer, and a closed group shows that a bot needs the user", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  list.press("group-category-Engineering");
  const before = list.rows();
  list.list.point(true, cx);
  world.bots.ana = "blocked";
  list.list.last.bia = reply(9);
  assert.deepEqual(list.rows(), before);
  assert.ok(list.ids().includes("blocked-category-Engineering"));
  list.list.point(false, cx);
  assert.deepEqual(list.rows().slice(0, 1), ["bot-ana"]);
  assert.deepEqual(list.rows().slice(-2), ["bot-bia", "bot-davi"]);
});

test("under the pointer, a bot that comes or goes moves no other row", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  const before = list.rows();
  list.list.point(true, cx);
  list.list.last = { ...list.list.last, ana: reply(9), bia: reply(9), eva: reply(10) };
  list.list.names = [...names, "eva"];
  assert.deepEqual(list.rows(), [...before, "bot-eva"]);
  list.list.names = ["ana", "bia", "davi"];
  assert.deepEqual(list.rows(), before.filter((id) => id !== "bot-caio"));
  const heights = () => find(list.list.render(cx), "bots").node.kids.length;
  const kept = heights();
  list.list.point(false, cx);
  assert.deepEqual(list.rows(), ["group-rooms", "room-plans", "group-category-Engineering", "bot-ana", "group-others", "bot-bia", "bot-davi"]);
  assert.equal(heights(), kept - 2);
});

test("under the pointer, bots that arrive keep their order, can be pinned, and go away when the pointer leaves", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  const before = list.rows();
  const come = (...added) => {
    list.list.names = [...added, ...names];
  };
  list.list.point(true, cx);
  come("eva");
  list.rows();
  come("dan", "eva");
  assert.deepEqual(list.rows(), [...before, "bot-eva", "bot-dan"]);
  come("eva");
  assert.deepEqual(list.rows(), [...before, "bot-eva"]);
  come();
  list.rows();
  list.list.point(false, cx);
  assert.deepEqual(list.rows(), before);
  assert.equal(find(list.list.render(cx), "bots").node.kids.length, before.length);
  list.list.point(true, cx);
  come("eva");
  list.rows();
  list.list.togglePin("eva", cx);
  assert.equal(list.rows()[0], "bot-eva");
});

test("under the pointer, the order waits also when everything is pinned", async () => {
  await inEngineering("ana");
  world.shared["bots.pinned"] = [...names, "#plans"];
  const list = openList();
  const before = list.rows();
  list.list.point(true, cx);
  list.list.last.ana = reply(9);
  assert.deepEqual(list.rows(), before);
  list.list.point(false, cx);
  assert.equal(list.rows()[0], "bot-ana");
});

test("under the pointer, the only bot with a category can go and the titles stay", async () => {
  await inEngineering("ana");
  const list = openList();
  const before = list.rows();
  list.list.point(true, cx);
  list.list.names = ["bia", "caio", "davi"];
  assert.deepEqual(list.rows(), before.filter((id) => id !== "bot-ana"));
  list.list.point(false, cx);
  assert.deepEqual(list.rows(), ["bot-davi", "bot-caio", "bot-bia", "room-plans"]);
});

test("messages that load before the bots are listed don't forget the closed groups", async () => {
  await inEngineering("ana");
  world.shared["bots.closedGroups"] = ["category-Engineering"];
  const { list } = openList();
  Object.assign(list, { names: [], listed: false });
  list.settleGroups();
  assert.deepEqual([world.shared["bots.closedGroups"], list.ready], [["category-Engineering"], false]);
});

test("the order that is there before the messages load isn't kept under the pointer", async () => {
  await inEngineering("ana", "caio");
  const { list, rows } = openList();
  const { last } = list;
  list.last = {};
  list.point(true, cx);
  rows();
  list.last = last;
  list.settleGroups();
  assert.deepEqual(rows().slice(-5), ["bot-caio", "bot-ana", "group-others", "bot-davi", "bot-bia"]);
});

test("a category that nobody has any more is forgotten as closed, and the others stay closed", async () => {
  await inEngineering("ana");
  await saveProfile("bia", { category: "Design" });
  const list = openList();
  ["group-category-Engineering", "group-category-Design", "group-rooms"].forEach((id) => {
    list.rows();
    list.press(id);
  });
  await saveProfile("ana", { category: "" });
  list.list.settleGroups();
  assert.deepEqual(world.shared["bots.closedGroups"], ["category-Design", "rooms"]);
});

test("a change of another field leaves the category as it is", async () => {
  await saveProfile("ana", { category: "Engineering" });
  world.shared["bots.profiles"] = {};
  await saveProfile("ana", { reports_to: "bia" });
  assert.deepEqual([readProfile("ana").category, readProfile("ana").reports_to], ["Engineering", "bia"]);
});

test("under the pointer, what the user changes still moves, and a window that isn't seen doesn't hold the order", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  list.rows();
  list.list.point(true, cx);
  list.list.togglePin("bia", cx);
  assert.equal(list.rows()[0], "bot-bia");
  world.window = { visible: false };
  world.bots.caio = "blocked";
  assert.equal(list.rows()[0], "bot-caio");
});

test("the search looks in closed groups and shows no titles", async () => {
  await inEngineering("ana", "caio");
  const list = openList();
  list.press("group-category-Engineering");
  list.list.typed = "a";
  assert.deepEqual(list.rows(), ["bot-davi", "bot-caio", "bot-bia", "bot-ana", "room-plans"]);
});

test("the groups are made once for each change", () => {
  const groups = new Groups();
  const team = (second) => [{ name: "ana", category: "A", last: { time: at(second) } }, { name: "bia", last: { time: at(2) } }];
  const first = groups.follow(team(1), false);
  assert.equal(groups.follow(team(1), false), first);
  assert.notEqual(groups.follow(team(3), false), first);
});

test("the names of the groups of the app can be categories without mixing", () => {
  const groups = groupsOf([{ name: "ana", category: "Rooms" }, { name: "bia", category: "No category" }, { name: "caio" }, { name: "plans", room: true }]);
  assert.deepEqual(groups.map(({ id, title, keys }) => [id, title, keys]), [
    ["rooms", "Rooms", ["#plans"]],
    ["category-No category", "No category", ["bia"]],
    ["category-Rooms", "Rooms", ["ana"]],
    ["others", "No category", ["caio"]],
  ]);
});

test("a category is cleaned, takes the spelling in use and has a limit", () => {
  assert.equal(categoryFrom("  Data\n  and\tAI ", []), "Data and AI");
  assert.equal(categoryFrom("ENGENHARIA É", ["Engenharia é"]), "Engenharia é");
  assert.equal(categoryFrom("Cafe\u0301", ["Café"]), "Café");
  ["", "   ", "\u200b\u200d", "\u202e", "\u3164", "\u2800"].forEach((text) => assert.equal(categoryFrom(text, []), ""));
  assert.equal(categoryFrom("Eng\u200bineering", ["Engineering"]), "Engineering");
  assert.equal(categoryFrom("👩‍💻", []), "👩‍💻");
  assert.equal(categoryFrom("🚀".repeat(longestCategory), []), "🚀".repeat(longestCategory));
  assert.throws(() => categoryFrom("a".repeat(longestCategory + 1), []), /up to 24 characters/);
});

for (const category of [`It's "R&D"; drop table bot_categories; --`.slice(0, 24), "👩‍💻 Código", "a;\nb"]) {
  test(`the category ${JSON.stringify(category)} is saved as written`, async () => {
    await saveProfile("ana", { category });
    assert.equal(readProfile("ana").category, category);
  });
}

function openProfile(name) {
  const view = new ProfileView();
  view.init(() => {});
  view.open(name, cx);
  const bot = { name, folder: `${world.home}/botz/${name}`, agent: "claude", status: "idle", address: `t-${name}` };
  const draw = () => find(view.render(bot, true, [], []), "categories");
  return {
    view,
    shown: () => texts(draw()).slice(1),
    press: (id) => press(draw(), id, cx),
    async write(category) {
      view.category.set_value(category);
      view.change({ category }, cx);
      view.save(cx);
      await settle();
    },
  };
}

test("the profile writes, chooses and takes away a category, and keeps the rest", async () => {
  await saveProfile("ana", { role: "Writer", color: "ansi3" });
  await openProfile("bia").write("  Engineering ");
  const profile = openProfile("ana");
  assert.deepEqual(profile.shown(), ["Engineering"]);
  profile.press("category-Engineering");
  assert.equal(readProfile("ana").category, null);
  profile.view.save(cx);
  await settle();
  assert.deepEqual([readProfile("ana").category, readProfile("ana").role, readProfile("ana").color], ["Engineering", "Writer", "ansi3"]);
  assert.deepEqual(profile.view.unsaved(), {});
  assert.deepEqual(profile.shown(), ["Engineering", "None"]);
  profile.press("no-category");
  profile.view.save(cx);
  await settle();
  assert.equal(readProfile("ana").category, null);
});

test("the profile takes the spelling in use, lets the only bot change it, and refuses a long one", async () => {
  await openProfile("bia").write("engineering");
  await openProfile("bia").write("Engineering");
  assert.equal(readProfile("bia").category, "Engineering");
  const profile = openProfile("ana");
  await profile.write("ENGINEERING");
  assert.equal(readProfile("ana").category, "Engineering");
  assert.deepEqual(profile.view.unsaved(), {});
  await profile.write("x".repeat(25));
  assert.match(profile.view.error, /up to 24 characters/);
  assert.equal(readProfile("ana").category, "Engineering");
  assert.equal(profile.view.unsaved().category.length, 25);
});

test("a new bot with an old name has no category, and a gone bot gives no choices", async () => {
  await query`insert into bot_categories (bot, category) values ('eva', 'Old')`;
  await query`insert into bot_categories (bot, category) values ('fabio', 'Old')`;
  await loadProfiles();
  assert.deepEqual(categoriesOfOthers("ana"), []);
  await createBot("eva", { agent: "claude" });
  assert.equal(readProfile("eva").category ?? null, null);
  await createBot("fabio", { agent: "claude", profile: { role: "Writer" } });
  assert.deepEqual([readProfile("eva").category ?? null, readProfile("fabio").category, readProfile("fabio").role], [null, null, "Writer"]);
});

test("the category isn't sent to other bots", async () => {
  await saveProfile("ana", { role: "Writer", category: "Secretariat" });
  assert.doesNotMatch(JSON.stringify(describedBot(readDescribed("ana"))), /Secretariat/);
});

test("a database that the previous version made opens and gets the categories", async () => {
  await query`drop table bot_categories`;
  await query`insert into bot_profiles (bot, role) values ('ana', 'Writer')`;
  await saveProfile("ana", { role: "Writer", category: "Engineering" });
  assert.deepEqual([readProfile("ana").role, readProfile("ana").category], ["Writer", "Engineering"]);
});

test("the order of one group is the order of the conversations", () => {
  const team = [{ name: "ana", last: { time: at(1) } }, { name: "bia", last: { time: at(2) } }, { name: "caio" }];
  assert.deepEqual(groupsOf(team)[0].keys, team.toSorted(compareConversations).map(({ name }) => name));
});

const host = { ...cx, timer: { every: () => ({ detach() {} }) } };
const places = {
  "the chat": async () => {
    const chat = new BotsChat();
    chat.init(host);
    return (name) => chat.header({ name, status: "idle", agent: "claude" });
  },
  "a room": async () => {
    const room = new RoomChat();
    room.init(host);
    return (sender) => room.content({ id: 1, sender, text: "Hello", time: at(1) });
  },
  "the board": async () => {
    await query`insert into tasks (id, title, details, bot, state) values (1, 'One', '', 'ana', 'todo'), (2, 'Two', '', 'bia', 'todo'), (3, 'Three', '', 'davi', 'todo')`;
    announce();
    const board = new Board();
    board.init(host);
    world.shared["bots.view"] = "board";
    board.follow(host);
    await settle();
    return (name) => find(board.render(host), `task-${{ ana: 1, bia: 2, davi: 3 }[name]}`);
  },
};
for (const [place, open] of Object.entries(places)) {
  test(`${place} shows the category next to the name, follows a change and shows nothing without one`, async () => {
    await saveProfile("ana", { category: "Engineering" });
    const draw = await open();
    const tag = (name) => find(draw(name), `category-of-${name}`);
    assert.deepEqual(texts(tag("ana")), ["Engineering"]);
    assert.equal(tag("davi"), null);
    await saveProfile("ana", { category: "Design" });
    await saveProfile("davi", { category: "Design" });
    assert.deepEqual([texts(tag("ana")), texts(tag("davi"))], [["Design"], ["Design"]]);
    await saveProfile("ana", { category: "" });
    assert.equal(tag("ana"), null);
  });
}

test("the lead of an epic has the tag on the board", async () => {
  await saveProfile("ana", { category: "Engineering" });
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Big', '', 'ana', 'todo')`;
  await query`insert into epics (task) values (1)`;
  announce();
  const board = new Board();
  board.init(host);
  world.shared["bots.view"] = "board";
  board.follow(host);
  await settle();
  assert.deepEqual(texts(find(find(board.render(host), "epic-1"), "category-of-ana")), ["Engineering"]);
});
