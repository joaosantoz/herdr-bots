import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { BotsChat } = await import(base + "chat.js");
const { choiceOptions, loadChoices, readChoice, saveChoice } = await import(base + "choices.js");
const { createBot } = await import(base + "create.js");
const { chatDraft, noteDraft, profileDraft, readDraft, roomDraft, saveDraft } = await import(base + "drafts.js");
const { BotsList } = await import(base + "list.js");
const { allow } = await import(base + "permissions.js");
const { loadProfiles, readProfile, saveProfile } = await import(base + "profiles.js");
const { MemoryView } = await import(base + "memory.js");
const { quoteOf, readQuote, saveQuote } = await import(base + "quotes.js");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    pending.push(work(cx));
  },
  timer: { every() {} },
};
const folder = (name) => `${world.home}/botz/${name}`;
const opus = { model: "opus", effort: "high", label: "Opus high" };
const quote = quoteOf({ id: "1", time: "2026-12-23T10:00:00.000Z", text: "It's the plan" }, "eva");
const former = async () => (await query`select bot, data, created_at from former_bots order by id`).map(({ data, ...row }) => ({ ...row, data: JSON.parse(data) }));

async function leave(name) {
  await saveProfile(name, { role: "Old role", description: "It's old", reports_to: "ana", color: "ansi3", category: "Old" });
  await saveChoice(name, "claude", opus);
  await saveChoice(name, "devin", { ...opus, model: "swe" });
  saveDraft(chatDraft(name), "old \"text\"\n🚀");
  saveQuote(chatDraft(name), quote);
  world.shared["bots.pinned"] = [...(world.shared["bots.pinned"] ?? []), name];
  world.shared["bots.read"] = { ...world.shared["bots.read"], [name]: 5 };
}

const stateOf = (name) => ({ ...readProfile(name), choice: readChoice(name, "claude"), draft: readDraft(chatDraft(name)), quote: readQuote(chatDraft(name)), pinned: world.shared["bots.pinned"].includes(name), read: world.shared["bots.read"][name] });

async function reload() {
  world.shared["bots.profiles"] = null;
  world.shared["bots.models"] = null;
  await loadProfiles();
  await loadChoices();
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  ["ana", "eva"].forEach((name) => mkdirSync(folder(name), { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", eva: "claude" } }, bots: {}, hc: [], notified: [], beforeExec: null, props: { botsRoot: "~/botz" } });
  await leave("ana");
  await leave("eva");
});
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const [version, usesProgram] of Object.entries({ "the SQLite of Node": false, "the sqlite3 program": true })) {
  test(`a new bot takes nothing from the deleted one, all is kept with the name and the time, and the others lose nothing, with ${version}`, async (context) => {
    world.usesProgram = usesProgram;
    context.after(() => (world.usesProgram = false));
    const others = stateOf("ana");
    saveDraft(roomDraft("eva"), "for the room eva");
    world.shared["bots.pinned"] = [...world.shared["bots.pinned"], "#eva"];
    rmSync(folder("eva"), { recursive: true });
    assert.equal(await createBot("eva", { agent: "claude" }), null);
    const empty = { choice: { model: "", effort: "", label: "" }, draft: null, quote: null, pinned: false, read: undefined };
    assert.deepEqual(stateOf("eva"), empty);
    await reload();
    assert.deepEqual(stateOf("eva"), empty);
    assert.deepEqual(await choiceOptions("eva", "claude"), []);
    assert.deepEqual(stateOf("ana"), others);
    assert.deepEqual([readDraft(roomDraft("eva")), world.shared["bots.pinned"]], ["for the room eva", ["ana", "#eva"]]);
    const [kept, ...more] = await former();
    assert.equal(more.length, 0);
    assert.equal(kept.bot, "eva");
    assert.ok(Math.abs(Date.now() - Date.parse(kept.created_at)) < 60000);
    assert.deepEqual(kept.data, {
      draft: "old \"text\"\n🚀",
      quote,
      pinned: true,
      read: 5,
      profile: { role: "Old role", description: "It's old", reports_to: "ana", color: "ansi3" },
      category: "Old",
      models: [{ agent: "claude", ...opus }, { agent: "devin", ...opus, model: "swe" }],
    });
  });
}

test("what is chosen for the new bot stays, and a name that left nothing keeps nothing", async () => {
  rmSync(folder("eva"), { recursive: true });
  assert.equal(await createBot("eva", { agent: "claude", profile: { role: "New role" }, choice: { ...opus, model: "sonnet" } }), null);
  assert.deepEqual([readProfile("eva").role, readProfile("eva").description, readChoice("eva", "claude").model, readChoice("eva", "devin").model], ["New role", null, "sonnet", ""]);
  assert.equal(await createBot("dan", { agent: "claude" }), null);
  assert.deepEqual((await former()).map(({ bot }) => bot), ["eva"]);
});

for (const [left, prepare] of Object.entries({
  draft: () => saveDraft(chatDraft("dan"), "only this"),
  models: () => saveChoice("dan", "claude", opus),
})) {
  test(`a name that left only its ${left} is kept too`, async () => {
    await prepare();
    assert.equal(await createBot("dan", { agent: "claude" }), null);
    assert.deepEqual((await former()).map(({ bot, data }) => [bot, Object.keys(data)]), [["dan", [left]]]);
    assert.deepEqual([readDraft(chatDraft("dan")), readChoice("dan", "claude").model], [null, ""]);
  });
}

test("a bot that exists loses nothing when someone creates its name", async () => {
  const before = stateOf("eva");
  assert.match(await createBot("eva", { agent: "claude" }), /already a bot/);
  assert.deepEqual(stateOf("eva"), before);
  assert.deepEqual(await former(), []);
});

test("if it can't be kept, nothing is cleared and no bot is created", async () => {
  const before = stateOf("eva");
  await allow("eva", "board");
  rmSync(folder("eva"), { recursive: true });
  await query`create trigger refuse before insert on former_bots begin select raise(abort, 'disk is full'); end`;
  assert.match(await createBot("eva", { agent: "claude" }), /disk is full/);
  assert.equal(existsSync(folder("eva")), false);
  await reload();
  assert.deepEqual(stateOf("eva"), before);
  assert.equal((await query`select permission from bot_permissions where bot = 'eva'`).length, 1);
});

test("a very long text is kept too", async () => {
  const text = "a".repeat(300000);
  saveDraft(chatDraft("eva"), text);
  rmSync(folder("eva"), { recursive: true });
  assert.equal(await createBot("eva", { agent: "claude" }), null);
  assert.equal((await former())[0].data.draft, text);
});

test("if it can't be cleared, it isn't kept twice", async () => {
  const before = stateOf("eva");
  rmSync(folder("eva"), { recursive: true });
  await query`create trigger refuse before delete on bot_models begin select raise(abort, 'no'); end`;
  assert.match(await createBot("eva", { agent: "claude" }), /Couldn't save the bot/);
  await reload();
  assert.deepEqual([stateOf("eva"), await former()], [before, []]);
});

async function readFolders(loadMessages = async () => {}) {
  const list = new BotsList();
  list.init({ ...cx, spawn() {} });
  if (loadMessages) list.loadMessages = loadMessages;
  await list.load(cx);
  return list;
}

test("a folder that goes away and comes back is the same bot", async () => {
  const before = stateOf("eva");
  renameSync(folder("eva"), `${world.home}/away`);
  assert.deepEqual((await readFolders()).names, ["ana"]);
  renameSync(`${world.home}/away`, folder("eva"));
  await readFolders();
  await reload();
  assert.deepEqual([stateOf("eva"), await former()], [before, []]);
});

test("a folder of bots that can't be read clears nothing", async () => {
  const before = [stateOf("ana"), stateOf("eva")];
  chmodSync(`${world.home}/botz`, 0o300);
  const { error } = await readFolders().finally(() => chmodSync(`${world.home}/botz`, 0o700));
  assert.ok(error);
  await reload();
  assert.deepEqual([[stateOf("ana"), stateOf("eva")], await former()], [before, []]);
});

function openChat() {
  const chat = new BotsChat();
  chat.init(cx, { follow: () => null, retry() {} });
  chat.opened = [];
  chat.open = (name) => {
    chat.opened.push(name);
    chat.message.set_value(readDraft(chatDraft(name)) ?? "");
    Object.assign(chat, { name, filled: name });
  };
  world.shared["bots.selected"] = "eva";
  chat.render(cx);
  chat.message.set_value("old text");
  saveDraft(profileDraft("eva"), { changes: { role: "Unsaved" } });
  saveDraft(profileDraft("ana"), { changes: { role: "Hers" } });
  saveDraft(noteDraft("eva"), "old note");
  chat.render(cx);
  assert.deepEqual([chat.opened, readDraft(chatDraft("eva"))], [["eva"], "old text"]);
  rmSync(folder("eva"), { recursive: true });
  return chat;
}

const unsaved = () => [readDraft(chatDraft("eva")), readDraft(profileDraft("eva")), readDraft(noteDraft("eva")), readDraft(profileDraft("ana"))];
const onlyOfAna = [null, null, null, { changes: { role: "Hers" } }];

test("a chat that still has the text of the old bot opens the new one empty", async () => {
  const chat = openChat();
  await createBot("eva", { agent: "claude" });
  chat.render(cx);
  chat.render(cx);
  assert.deepEqual(chat.opened, ["eva", "eva"]);
  assert.deepEqual(unsaved(), onlyOfAna);
});

test("what wasn't saved of the old bot is gone also when the list moved to another bot", async () => {
  const chat = openChat();
  await readFolders(null);
  assert.equal(world.shared["bots.selected"], "ana");
  chat.render(cx);
  await createBot("eva", { agent: "claude" });
  world.shared["bots.selected"] = "eva";
  chat.render(cx);
  assert.deepEqual(chat.opened, ["eva", "ana", "eva"]);
  assert.deepEqual(unsaved(), onlyOfAna);
});

test("the note for the memory of the old bot doesn't return while the new one opens", async () => {
  const bot = { name: "eva", folder: folder("eva"), status: "idle" };
  const waiting = [];
  const later = { notify() {}, spawn: (work) => waiting.push(work) };
  world.shared["bots.selected"] = "eva";
  const memory = new MemoryView();
  memory.init(() => null);
  memory.load = () => new Promise(() => {});
  const draw = () => memory.render(bot, true, [], later);
  const settle = () => waiting.splice(0).forEach((work) => work(later));
  draw();
  settle();
  memory.note.set_value("old note");
  draw();
  memory.requests.eva = { message: { state: "waiting" }, started: false };
  assert.equal(readDraft(noteDraft("eva")), "old note");
  rmSync(folder("eva"), { recursive: true });
  await createBot("eva", { agent: "claude" });
  memory.forget("eva");
  draw();
  draw();
  settle();
  draw();
  assert.deepEqual([memory.note.value(), readDraft(noteDraft("eva")), memory.requests], ["", null, {}]);
});

test("what changes while the old data is being kept isn't lost", async () => {
  const other = quoteOf({ id: "2", time: "2026-12-23T11:00:00.000Z", text: "Another" }, "eva");
  rmSync(folder("eva"), { recursive: true });
  world.beforeExec = (sql) => {
    if (!sql.includes("insert into former_bots")) return;
    world.beforeExec = null;
    saveDraft(chatDraft("eva"), "written meanwhile");
    saveQuote(chatDraft("eva"), other);
    world.shared["bots.read"] = { ...world.shared["bots.read"], eva: 9 };
  };
  assert.equal(await createBot("eva", { agent: "claude" }), null);
  assert.deepEqual([stateOf("eva").draft, stateOf("eva").quote, stateOf("eva").read, stateOf("eva").pinned], ["written meanwhile", other, 9, false]);
  const [{ data }] = await former();
  assert.deepEqual([data.draft, data.quote, data.read], ["old \"text\"\n🚀", quote, 5]);
});

test("a bot pinned while there was nothing to keep stays pinned", async () => {
  world.beforeExec = (sql) => {
    if (!sql.includes("insert into former_bots")) return;
    world.beforeExec = null;
    world.shared["bots.pinned"] = ["ana", "dan"];
  };
  assert.equal(await createBot("dan", { agent: "claude" }), null);
  assert.deepEqual(world.shared["bots.pinned"], ["ana", "dan"]);
});
