import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { createBot } = await import(base + "create.js");
const { BotsChat } = await import(base + "chat.js");
const { BotOpener } = await import(base + "bot-opener.js");
const { ConversationOpener } = await import(base + "conversation-opener.js");
const { RoomCourier } = await import(base + "courier.js");
const { query } = await import(base + "database.js");
const { chatDraft, readDraft, saveDraft } = await import(base + "drafts.js");
const { HeldNames } = await import(base + "held-names.js");
const { changeBot } = await import(base + "handoff.js");
const { checkFolders, identityOf, isUnknown, unknownBots } = await import(base + "known-folders.js");
const { BotsList } = await import(base + "list.js");
const { forgetOldBot, outgoingQueues, saveOutgoing } = await import(base + "outgoing.js");
const { allow } = await import(base + "permissions.js");
const { readMessages, saveFile } = await import(base + "phone-files.js");
const { loadProfiles, readProfile, saveProfile } = await import(base + "profiles.js");
const { answerNew, answerSame, newBot, sameBots } = await import(base + "returning-bots.js");
const rooms = await import(base + "rooms.js");
const { readBot, saveAgent, startBot } = await import(base + "team.js");
const { canSendTo } = await import(base + "unsent-text.js");
const { gather } = await import(base + "waiting.js");
const { find, press, texts } = await import("gpui-kit");
const { Inbox } = await import(base + "inbox.js");
const { askInChat, askInList } = await import(base + "returning-view.js");

const cx = { notify() {}, spawn() {}, timer: { every() {} } };
const folder = (name) => `${world.home}/botz/${name}`;
const birthPath = (name) => `${folder(name)}/.herdr-bot.json`;
const team = ["ana", "bia", "eva"];
const called = (command) => world.hc.filter(([name]) => name === command);
const savedPlaces = async () => Object.fromEntries((await query`select bot, place from bot_folders`).map(({ bot, place }) => [bot, place]));
const held = () => Object.keys(unknownBots());

function replaceByHand(name) {
  rmSync(folder(name), { recursive: true });
  mkdirSync(folder(name));
  writeFileSync(`${folder(name)}/AGENTS.md`, "# Another");
}

async function start(name) {
  world.hc.length = 0;
  await startBot(readBot(name));
  return called("run").map((args) => args.slice(args.lastIndexOf("--") + 1).join(" "));
}

async function loadList(changes = {}) {
  const list = new BotsList();
  list.init(cx);
  Object.assign(list, changes);
  await list.load(cx);
  return list;
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  team.forEach((name) => mkdirSync(folder(name), { recursive: true }));
  Object.assign(world, {
    shared: {}, bots: {}, hc: [], notified: [], beforeExec: null, usesProgram: false, diskOf: null, onHc: null, props: { botsRoot: "~/botz" },
    knownAgents: ["claude", "devin"].map((key) => ({ key, installed: true, run: [key] })),
    answerHc(args) {
      if (args[0] !== "run") return null;
      const name = args[args.indexOf("--name") + 1];
      world.bots[name] = "idle";
      return { stdout: JSON.stringify({ address: `t-${name}` }) };
    },
    writeTextFile: (path, text) => writeFileSync(path, text),
  });
  await saveAgent("eva", "devin");
  await saveProfile("eva", { role: "Old role" });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("the first reading after an update holds none of the bots of today, and nor does the next one", async () => {
  await query`insert into bots (name, agent) values ('gone', 'claude')`;
  await checkFolders(team);
  await checkFolders(team);
  assert.deepEqual(held(), []);
  assert.equal((await savedPlaces()).gone, "");
  assert.deepEqual(await start("eva"), ["devin"]);
  await query`insert into bots (name, agent) values ('later', 'claude')`;
  await checkFolders(team);
  assert.equal((await savedPlaces()).later, undefined);
});

test("a folder that is away in the first reading holds nobody else, and asks when it comes back, with nothing lost", async () => {
  renameSync(folder("eva"), `${world.home}/away`);
  await checkFolders(["ana", "bia"]);
  assert.deepEqual(held(), []);
  renameSync(`${world.home}/away`, folder("eva"));
  await checkFolders(team);
  assert.deepEqual(held(), ["eva"]);
  await sameBots(["eva"]);
  await checkFolders(team);
  assert.deepEqual([held(), readProfile("eva").role], [[], "Old role"]);
});

test("a new name, a folder that moved and came back and a backup with the file of the app ask nothing", async () => {
  await createBot("dan", { agent: "claude" });
  await checkFolders([...team, "dan"]);
  renameSync(folder("eva"), `${world.home}/away`);
  await checkFolders(["ana", "bia", "dan"]);
  renameSync(`${world.home}/away`, folder("eva"));
  cpSync(folder("dan"), `${world.home}/backup`, { recursive: true });
  rmSync(folder("dan"), { recursive: true });
  renameSync(`${world.home}/backup`, folder("dan"));
  mkdirSync(folder("new"));
  await checkFolders([...team, "dan", "new"]);
  assert.deepEqual(held(), []);
  assert.equal((await savedPlaces()).dan.split(" ")[1], await identityOf(folder("dan")));
});

test("a folder made by hand with an old name is held: it stays in the list, asks, doesn't start and receives nothing", async () => {
  await checkFolders(team);
  const before = await savedPlaces();
  replaceByHand("eva");
  const list = await loadList();
  assert.deepEqual([held(), list.names.toSorted()], [["eva"], team]);
  assert.deepEqual(gather(list.names.map(readBot), [], []).map(({ kind, bot }) => [kind, bot.name]), [["returned", "eva"]]);
  assert.deepEqual([await start("eva"), await canSendTo(readBot("eva")), await canSendTo(readBot("ana"))], [[], false, true]);
  await checkFolders(team);
  assert.deepEqual(await savedPlaces(), before);
});

test("a folder that changed is noticed before a start or a message, even if the list didn't read it yet", async () => {
  await checkFolders(team);
  replaceByHand("eva");
  world.bots.bia = "idle";
  assert.deepEqual(await start("eva"), []);
  assert.deepEqual(held(), ["eva"]);
  replaceByHand("bia");
  assert.equal(await canSendTo(readBot("bia")), false);
  assert.deepEqual(held(), ["eva", "bia"]);
});

async function prepareWork() {
  await checkFolders(team);
  await rooms.createRoom("one", ["ana", "eva"]);
  await rooms.readRooms();
  await rooms.postMessage("one", "", "for the room", 0, ["eva"]);
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Old card', '', 'eva', 'doing')`;
  await query`insert into task_runs (task, bot, state, comment) values (1, 'eva', 'waiting', '')`;
  await saveFile("messages/00000000-0000-4000-8000-000000000001.json", { id: "00000000-0000-4000-8000-000000000001", bot: "eva", text: "from the phone", time: Date.now(), state: "waiting" });
  await allow("eva", "board");
  saveDraft(chatDraft("eva"), "old text");
  outgoingQueues().eva = [{ kind: "pending", id: "message-1", text: "direct", state: "waiting", sentAt: 0, folder: await identityOf(folder("eva")) }];
  saveOutgoing();
  replaceByHand("eva");
}

const states = async () => [(await query`select state from room_deliveries`)[0].state, (await query`select state from task_runs`)[0].state];

test("New bot starts clean, receives nothing of what waited, and nothing is lost", async () => {
  world.usesProgram = true;
  await prepareWork();
  await checkFolders(team);
  await newBot("eva");
  await loadProfiles();
  assert.deepEqual([held(), readProfile("eva").role, readDraft(chatDraft("eva")), outgoingQueues().eva, readBot("eva").agent], [[], undefined, null, [], "claude"]);
  assert.deepEqual(await states(), ["failed", "failed"]);
  assert.match((await query`select problem from task_runs`)[0].problem, /waiting for the bot that had the name eva before/);
  assert.deepEqual((await readMessages()).map(({ state, text }) => [state, text]), [["unsent", "from the phone"]]);
  assert.deepEqual(await query`select permission from bot_permissions where bot = 'eva'`, []);
  const [{ data }] = await query`select data from former_bots where bot = 'eva'`;
  const { agent, messages, draft, profile } = JSON.parse(data);
  assert.deepEqual([agent, messages.map(({ text }) => text), draft, profile.role], ["devin", ["direct"], "old text", "Old role"]);
  assert.ok(existsSync(birthPath("eva")));
  assert.equal(readFileSync(`${folder("eva")}/AGENTS.md`, "utf8"), "# Another");
  await checkFolders(team);
  assert.deepEqual([held(), await start("eva")], [[], ["claude"]]);
});

test("Same bot keeps everything, and what waited goes out once", async () => {
  await prepareWork();
  await forgetOldBot(readBot("eva"));
  assert.equal(outgoingQueues().eva.length, 1);
  await checkFolders(team);
  await forgetOldBot(readBot("eva"));
  world.bots.eva = "idle";
  const courier = new RoomCourier();
  courier.init(cx);
  await courier.advance();
  assert.deepEqual([called("send").length, called("kill").length, await states()], [0, 0, ["waiting", "waiting"]]);
  await sameBots(["eva"]);
  assert.deepEqual([outgoingQueues().eva.map(({ text, folder: identity }) => [text, identity]), readProfile("eva").role, readDraft(chatDraft("eva")), readBot("eva").agent], [[["direct", await identityOf(folder("eva"))]], "Old role", "old text", "devin"]);
  await courier.advance();
  await courier.advance();
  assert.equal(called("send").filter((args) => args.at(-1).includes("for the room")).length, 1);
  assert.deepEqual((await readMessages()).map(({ state }) => state), ["waiting"]);
  assert.equal((await query`select count(*) as count from former_bots`)[0].count, 0);
});

test("with a terminal open, New bot is refused and the terminal stays", async () => {
  await checkFolders(team);
  replaceByHand("eva");
  await checkFolders(team);
  world.bots.eva = "idle";
  await answerNew("eva");
  assert.match(world.notified.at(-1).body, /A terminal named eva is still open/);
  assert.deepEqual([held(), called("kill"), readProfile("eva").role, existsSync(birthPath("eva"))], [["eva"], [], "Old role", false]);
});

for (const previous of [null, "{\"id\":\"mine\"}"]) {
  test(`if the old data can't be kept, New bot changes nothing (${previous ? "with" : "without"} a file)`, async () => {
    await checkFolders(team);
    replaceByHand("eva");
    if (previous) writeFileSync(birthPath("eva"), previous);
    await checkFolders(team);
    await query`create trigger refuse before insert on former_bots begin select raise(abort, 'disk is full'); end`;
    await answerNew("eva");
    assert.match(world.notified.at(-1).body, /disk is full/);
    assert.deepEqual([held(), readProfile("eva").role, existsSync(birthPath("eva")) && readFileSync(birthPath("eva"), "utf8")], [["eva"], "Old role", previous ?? false]);
  });
}

test("many folders that changed at the same time are answered at once", async () => {
  await checkFolders(team);
  team.forEach(replaceByHand);
  await checkFolders(team);
  assert.deepEqual(held(), team);
  await answerSame(held());
  await checkFolders(team);
  assert.deepEqual([held(), world.notified], [[], []]);
});

for (const file of ["without", "with"]) {
  test(`another number for the disk of all the bots, ${file} the hidden file, asks nothing`, async () => {
    if (file === "with") team.forEach((name) => writeFileSync(birthPath(name), JSON.stringify({ id: name })));
    world.diskOf = "71";
    await checkFolders(team);
    const before = await savedPlaces();
    world.diskOf = "72";
    world.bots.bia = "idle";
    assert.deepEqual([await start("ana"), await canSendTo(readBot("bia")), held()], [["claude"], true, []]);
    await checkFolders(team);
    assert.deepEqual([held(), await savedPlaces()], [[], before]);
  });

  test(`a bot already held stays held when the disk gets another number, ${file} the hidden file in the new folder`, async () => {
    world.diskOf = "71";
    await checkFolders(team);
    replaceByHand("eva");
    if (file === "with") writeFileSync(birthPath("eva"), JSON.stringify({ id: "another" }));
    await checkFolders(team);
    world.diskOf = "72";
    assert.deepEqual([await start("eva"), await canSendTo(readBot("eva"))], [[], false]);
    await checkFolders(team);
    assert.deepEqual(held(), ["eva"]);
  });
}

const evaOn = (disk, others) => `($_[0] =~ m{/eva$} ? ${disk} : ${others})`;

test("a bot on another disk, by a link, is known by that disk, whatever number the disk of the others gets", async () => {
  mkdirSync(`${world.home}/other`);
  renameSync(folder("eva"), `${world.home}/other/eva`);
  symlinkSync(`${world.home}/other/eva`, folder("eva"));
  world.diskOf = evaOn(80, 71);
  await checkFolders(team);
  world.diskOf = evaOn(80, 72);
  await checkFolders(team);
  assert.deepEqual([held(), await canSendTo(readBot("eva"))], [[], true]);
  for (const disks of [evaOn(81, 72), "80", "72"]) {
    world.diskOf = disks;
    await checkFolders(team);
    assert.deepEqual(held(), ["eva"], disks);
    assert.equal(await canSendTo(readBot("eva")), false);
  }
  world.diskOf = evaOn(80, 72);
  await checkFolders(team);
  assert.deepEqual(held(), []);
});

test("a folder with the same number on another disk is another folder", async () => {
  world.diskOf = "71";
  await checkFolders(team);
  world.diskOf = evaOn(80, 71);
  await checkFolders(team);
  assert.deepEqual(held(), ["eva"]);
});

test("a folder of bots that can't be read asks nothing and saves nothing", async () => {
  await checkFolders(team);
  const before = await savedPlaces();
  replaceByHand("eva");
  chmodSync(`${world.home}/botz`, 0o300);
  const list = await loadList({ loadMessages: async () => {} }).finally(() => chmodSync(`${world.home}/botz`, 0o700));
  assert.ok(list.error);
  assert.deepEqual([held(), await savedPlaces()], [[], before]);
});

test("a folder that can't be read when it is measured changes nothing", async () => {
  await checkFolders([...team, "ghost"]);
  assert.deepEqual([held(), (await savedPlaces()).ghost], [[], undefined]);
  replaceByHand("eva");
  await checkFolders(team);
  rmSync(folder("eva"), { recursive: true });
  await checkFolders(team);
  assert.ok(isUnknown("eva"));
  await answerSame(["eva"]);
  assert.match(world.notified.at(-1).body, /Couldn't read the folder of eva/);
});

test("a bot created in the app with an old name asks nothing, even if the list reads its folder meanwhile", async () => {
  await checkFolders(team);
  rmSync(folder("eva"), { recursive: true });
  let looks = 0;
  world.writeTextFile = async (path, text) => {
    writeFileSync(path, text);
    looks += 1;
    await checkFolders(team);
    assert.deepEqual(held(), []);
  };
  assert.equal(await createBot("eva", { agent: "claude" }), null);
  assert.ok(looks >= 4);
  await checkFolders(team);
  assert.deepEqual([held(), called("run").length], [[], 1]);
});

async function click(root, id) {
  const work = [];
  const clicked = { ...cx, spawn: (run) => work.push(run(cx)), timer: { after() {} }, stop_propagation() {} };
  press(root, id, clicked);
  await Promise.all(work);
}

test("one press answers Same bot, and New bot asks to press again", async () => {
  await checkFolders(team);
  assert.deepEqual(askInList(), []);
  replaceByHand("eva");
  await checkFolders(team);
  await click(askInList()[0], "new-eva");
  assert.deepEqual(held(), ["eva"]);
  assert.ok(texts(askInChat("eva")).includes("Press again to start clean"));
  await click(askInChat("eva"), "new-eva");
  assert.deepEqual([held(), existsSync(birthPath("eva"))], [[], true]);
  replaceByHand("ana");
  await checkFolders(team);
  await click(askInList()[0], "same-ana");
  assert.deepEqual([held(), existsSync(birthPath("ana"))], [[], false]);
});

test("several are answered at once in the list, or one by one in the Inbox, and New bot for all isn't offered", async () => {
  await checkFolders(team);
  team.forEach(replaceByHand);
  await checkFolders(team);
  assert.equal(find(askInList()[0], "new-ana"), null);
  await click(askInList()[0], "one-by-one");
  assert.equal(world.shared["bots.view"], "inbox");
  const inbox = new Inbox();
  inbox.init(cx, {});
  const [item] = gather(["bia"].map(readBot), [], []);
  await click(inbox.item(item, cx), "same-bia");
  assert.deepEqual(held(), ["ana", "eva"]);
  await click(askInList()[0], "same-ana");
  assert.deepEqual([held(), askInList()], [[], []]);
});

test("a change of agent or model doesn't close the terminal of a bot that waits for the answer", async () => {
  await checkFolders(team);
  world.bots.eva = "working";
  replaceByHand("eva");
  await assert.rejects(changeBot(readBot("eva"), "claude", {}), /Say first if eva is the same bot or a new one/);
  await assert.rejects(changeBot(readBot("eva"), "claude", {}), /Say first/);
  assert.deepEqual([held(), called("kill"), called("interrupt"), called("run"), await query`select agent from bots where name = 'eva'`], [["eva"], [], [], [], [{ agent: "devin" }]]);
});

test("a held bot stays held while its folder can't be read", async () => {
  await checkFolders(team);
  replaceByHand("eva");
  await checkFolders(team);
  rmSync(folder("eva"), { recursive: true });
  assert.deepEqual([await canSendTo(readBot("eva")), await canSendTo(readBot("ana"))], [false, true]);
});

async function insertRun(state) {
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Old card', '', 'eva', 'doing')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, 'eva', ${state}, '', '2020-01-01T00:00:00Z')`;
}

test("New bot ends what the old one was doing, so no reminder goes to the new one", async () => {
  await checkFolders(team);
  await rooms.createRoom("one", ["ana", "eva"]);
  await rooms.readRooms();
  await rooms.postMessage("one", "", "for the room", 0, ["eva"]);
  await query`update room_deliveries set state = 'sent'`;
  await insertRun("sent");
  replaceByHand("eva");
  await checkFolders(team);
  await newBot("eva");
  assert.deepEqual(await states(), ["failed", "failed"]);
  assert.equal((await query`select problem from task_runs`)[0].problem, "A new bot took the name before the end");
});

test("news about the cards of the old bot don't go to the new one", async () => {
  await checkFolders(team);
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Asked', '', 'ana', 'done')`;
  await query`drop view card_news; create view card_news as select 'eva' as bot, 1 as task, 7 as change, null as run, 'ana' as worker, 'done' as reason`;
  replaceByHand("eva");
  await checkFolders(team);
  await newBot("eva");
  assert.deepEqual(await query`select change, bot, state from start_notices`, [{ change: 7, bot: "eva", state: "sent" }]);
});

async function whileCheckWaits(check, work) {
  const { promise: hasRead, resolve: read } = Promise.withResolvers();
  const { promise: canGoOn, resolve: goOn } = Promise.withResolvers();
  world.afterExec = async (sql) => {
    if (!sql.includes("select bot, place, birth from bot_folders")) return;
    world.afterExec = null;
    read();
    await canGoOn;
  };
  const checking = check();
  await hasRead;
  await work();
  goOn();
  await checking;
}

const checks = { "the list": () => checkFolders(team), "a message": () => canSendTo(readBot("eva")) };

for (const [name, check] of Object.entries(checks)) {
  test(`a check by ${name} that began before the answer doesn't ask again`, async () => {
    for (const reply of [() => sameBots(["eva"]), () => newBot("eva")]) {
      await checkFolders(team);
      replaceByHand("eva");
      await checkFolders(team);
      await whileCheckWaits(check, reply);
      assert.deepEqual(held(), []);
    }
  });
}

test("a check by the list that began before a creation doesn't ask about the new bot", async () => {
  await checkFolders(team);
  rmSync(folder("eva"), { recursive: true });
  const { promise: isReady, resolve: ready } = Promise.withResolvers();
  const { promise: canFinish, resolve: finish } = Promise.withResolvers();
  world.writeTextFile = async (path, text) => {
    writeFileSync(path, text);
    if (!path.endsWith("/MEMORY.md")) return;
    ready();
    await canFinish;
  };
  const creation = createBot("eva", { agent: "claude" });
  await isReady;
  await whileCheckWaits(checks["the list"], () => {
    finish();
    return creation;
  });
  assert.deepEqual(held(), []);
});

test("a check by the list doesn't free a bot that a message found meanwhile, and saves nothing over the number", async () => {
  await checkFolders(team);
  const before = await savedPlaces();
  await whileCheckWaits(checks["the list"], async () => {
    replaceByHand("eva");
    await canSendTo(readBot("eva"));
  });
  assert.deepEqual([held(), await savedPlaces()], [["eva"], before]);
});

test("while the folder can't be checked, nothing starts or is sent, and nobody is asked", async () => {
  await checkFolders(team);
  const { PATH } = process.env;
  mkdirSync(`${world.home}/broken`);
  symlinkSync("/usr/bin/false", `${world.home}/broken/perl`);
  process.env.PATH = `${world.home}/broken:${PATH}`;
  try {
    await checkFolders(team);
    assert.deepEqual([await canSendTo(readBot("eva")), await start("eva"), held()], [false, [], []]);
    assert.match(world.notified.at(-1).body, /Couldn't check the folder of eva/);
  } finally {
    process.env.PATH = PATH;
  }
  assert.equal(await canSendTo(readBot("eva")), true);
});

function lockWhileChecking(context) {
  let release = null;
  context.after(() => release?.());
  world.beforeExec = async (sql) => {
    if (release || !sql.includes("select bot, place, birth from bot_folders")) return;
    const locker = spawn("sqlite3", [`${world.home}/botz/bots.db`]);
    release = async () => {
      if (locker.exitCode !== null) return;
      locker.stdin.end("rollback;\n");
      await once(locker, "close");
    };
    locker.stdin.write("begin exclusive;\nselect 'locked';\n");
    await once(locker.stdout, "data");
  };
  return () => release();
}

async function sendersOf() {
  const pending = [];
  const view = { ...cx, spawn: (work) => pending.push(work(view)) };
  const chat = new BotsChat();
  chat.init(view);
  await Promise.all(pending.splice(0));
  const courier = new RoomCourier();
  courier.init(cx);
  return {
    async chat() {
      chat.deliverWaiting(view);
      await Promise.all(pending.splice(0));
    },
    room: () => courier.advance(),
    card: () => courier.advance(),
  };
}

const waitingWork = {
  async chat() {
    outgoingQueues().eva = [{ kind: "pending", id: "message-1", text: "only once", state: "waiting", sentAt: 0, folder: await identityOf(folder("eva")) }];
    saveOutgoing();
    return () => outgoingQueues().eva[0].state;
  },
  async room() {
    await rooms.createRoom("one", ["ana", "eva"]);
    await rooms.readRooms();
    await rooms.postMessage("one", "", "only once", 0, ["eva"]);
    return async () => (await query`select state from room_deliveries`)[0].state;
  },
  async card() {
    await query`insert into tasks (id, title, details, bot, state) values (1, 'only once', '', 'eva', 'doing')`;
    await query`insert into task_runs (task, bot, state, comment) values (1, 'eva', 'waiting', '')`;
    return async () => (await query`select state from task_runs`)[0].state;
  },
};

for (const [place, prepare] of Object.entries(waitingWork)) {
  test(`with a database that stays busy, a message of the ${place} waits, isn't told as failed, and goes out once`, async (context) => {
    await checkFolders(team);
    const stateNow = await prepare();
    world.bots.eva = "idle";
    const senders = await sendersOf();
    world.hc.length = 0;
    const free = lockWhileChecking(context);
    await senders[place]();
    await free();
    assert.deepEqual([await stateNow(), called("send").length, world.notified, held()], ["waiting", 0, [], []]);
    await senders[place]();
    await senders[place]();
    assert.equal(called("send").filter((args) => args.at(-1).includes("only once")).length, 1);
    assert.deepEqual([await stateNow(), world.notified], ["sent", []]);
  });
}

function listView() {
  const ticks = [];
  const pending = [];
  const isOfFolders = (work) => String(work).includes("recognizeAgain");
  const view = { ...cx, spawn: (work) => isOfFolders(work) && pending.push(work(view)), timer: { every: (time, tick) => time === 1500 && ticks.push(tick) } };
  return { ticks, view, settled: () => Promise.all(pending.splice(0)) };
}

async function whileStuck(isStuckAt, work) {
  const { promise: isStuck, resolve: stick } = Promise.withResolvers();
  world.beforeExec = (sql) => {
    if (!isStuckAt(sql)) return null;
    world.beforeExec = null;
    stick();
    return new Promise(() => {});
  };
  work();
  await isStuck;
}

test("an answer that was cut in the middle doesn't hold the buttons for ever", async (context) => {
  await checkFolders(team);
  replaceByHand("eva");
  await checkFolders(team);
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await whileStuck((sql) => sql.includes("insert or replace into bot_folders"), () => answerSame(["eva"]));
  await answerSame(["eva"]);
  assert.deepEqual(held(), ["eva"]);
  context.mock.timers.tick(30000);
  await answerSame(["eva"]);
  assert.deepEqual([held(), world.notified], [[], []]);
});

test("a creation that was cut in the middle doesn't leave the name without the question", async (context) => {
  const names = [...team, "leo"];
  mkdirSync(folder("leo"));
  await checkFolders(names);
  rmSync(folder("leo"), { recursive: true });
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await whileStuck((sql) => sql.includes("former_bots"), () => createBot("leo", { agent: "claude" }));
  await checkFolders(names);
  assert.deepEqual([held(), await canSendTo(readBot("leo"))], [[], true]);
  const { ticks, view, settled } = listView();
  const list = new BotsList();
  list.init(view);
  list.names = names;
  ticks.at(-1)(view);
  await settled();
  assert.deepEqual(held(), []);
  context.mock.timers.tick(30000);
  let checks = 0;
  world.beforeExec = (sql) => {
    if (!sql.includes("select bot, place, birth from bot_folders")) return;
    checks += 1;
    if (checks === 1) throw new Error("database is locked");
  };
  for (let count = 0; count < 4; count += 1) {
    ticks.at(-1)(view);
    await settled();
  }
  world.beforeExec = null;
  assert.deepEqual([checks, world.notified], [2, []]);
  assert.deepEqual([held(), await canSendTo(readBot("leo"))], [["leo"], false]);
});

test("the end of an old hold doesn't free a newer one", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const names = new HeldNames(500);
  const releaseOld = names.hold(["eva"]);
  context.mock.timers.tick(500);
  assert.equal(names.has("eva"), false);
  const releaseNew = names.hold(["eva"]);
  releaseOld();
  assert.equal(names.has("eva"), true);
  releaseNew();
  assert.equal(names.has("eva"), false);
});

test("the first reading keeps the missing names even if the app created a bot before it", async () => {
  await query`insert into bots (name, agent) values ('gone', 'claude')`;
  await createBot("dan", { agent: "claude" });
  await checkFolders([...team, "dan"]);
  assert.equal((await savedPlaces()).gone, "");
  mkdirSync(folder("gone"));
  await checkFolders([...team, "dan", "gone"]);
  assert.deepEqual(held(), ["gone"]);
});

test("a new conversation that was about to open waits for the answer, and its card doesn't fail", async () => {
  await checkFolders(team);
  await insertRun("waiting");
  const [{ id: run }] = await query`select id from task_runs`;
  await query`insert into bot_conversations (bot, agent, run, state) values ('eva', 'devin', ${String(run)}, 'restarting')`;
  replaceByHand("eva");
  await new ConversationOpener().advance({ id: run, run, bot: "eva", state: "restarting" });
  assert.deepEqual([held(), (await query`select state from task_runs`)[0].state, called("run")], [["eva"], "waiting", []]);
});

test("a failure after the old data was kept says how to finish, and the second press doesn't keep it twice", async () => {
  world.usesProgram = true;
  await prepareWork();
  await checkFolders(team);
  await query`create trigger refuse before delete on bot_conversations begin select raise(abort, 'busy'); end`;
  await query`insert into bot_conversations (bot, agent, run, state) values ('eva', 'devin', 1, 'open')`;
  await answerNew("eva");
  assert.match(world.notified.at(-1).body, /Press New bot again to finish: .*busy/);
  assert.deepEqual(held(), ["eva"]);
  await query`drop trigger refuse`;
  await answerNew("eva");
  const kept = (await query`select data from former_bots`).map(({ data }) => JSON.parse(data));
  assert.deepEqual([held(), kept.filter(({ messages }) => messages).length, kept.filter(({ profile }) => profile).length], [[], 1, 1]);
});

test("a number that changed between the check and its record isn't replaced", async () => {
  await createBot("dan", { agent: "claude" });
  cpSync(folder("dan"), `${world.home}/backup`, { recursive: true });
  rmSync(folder("dan"), { recursive: true });
  renameSync(`${world.home}/backup`, folder("dan"));
  world.beforeExec = async (sql) => {
    if (!sql.includes("on conflict (bot) do update set place")) return;
    world.beforeExec = null;
    await query`update bot_folders set place = '1 2', birth = 'other' where bot = 'dan'`;
  };
  await checkFolders([...team, "dan"]);
  assert.equal((await savedPlaces()).dan, "1 2");
});

test("a card for a bot that is off waits for the answer, even if the list didn't read its folder yet", async () => {
  await checkFolders(team);
  await insertRun("waiting");
  const [run] = await query`select id, task, bot, state from task_runs`;
  replaceByHand("eva");
  await new BotOpener().open(run, readBot("eva"));
  assert.deepEqual([held(), (await query`select state from task_runs`)[0].state, called("run")], [["eva"], "waiting", []]);
});

test("while the folder of all the bots can't be measured, nobody is asked and nothing is sent", async () => {
  world.diskOf = "71";
  await checkFolders(team);
  const before = await savedPlaces();
  world.diskOf = "($_[0] =~ m{/botz$} ? return : 71)";
  await checkFolders(team);
  assert.deepEqual([held(), await savedPlaces(), await canSendTo(readBot("eva"))], [[], before, false]);
});
