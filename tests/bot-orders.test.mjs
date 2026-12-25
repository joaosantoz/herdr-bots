import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { bots, card, cleanUp, cx, openTerminals, prepare, run, showLayout, start, task } from "./support/command.mjs";
const { listed, shown, started } = await import("./support/hc-shapes.mjs");
const { texts } = await import("gpui-kit");
const { world } = await import("herdr");
const base = "../mods/bots/";
const { BotOpener } = await import(base + "bot-opener.js");
const { stopOf } = await import(base + "bot-orders.js");
const { BotsChat } = await import(base + "chat.js");
const { query } = await import(base + "database.js");
const { OrderHistory } = await import(base + "order-history.js");
const { OutsideChanges } = await import(base + "outside-changes.js");
const { allow, refuse } = await import(base + "permissions.js");
const { Questions } = await import(base + "questions.js");
const { readOpenRuns } = await import(base + "tasks.js");
const { readBot } = await import(base + "team.js");

let outside;
let terminals;
let nextStatus;
const calls = (name) => world.hc.filter(([called]) => called === name);
const programs = {
  ls: () => ({ stdout: JSON.stringify({ terminals: terminals.map(listed) }) }),
  get: (args) => ({ stdout: JSON.stringify(shown(terminals.find(({ address }) => address === args.at(-1)))) }),
  kill(args) {
    const { name } = terminals.find(({ address }) => address === args.at(-1));
    terminals = terminals.filter((terminal) => terminal.name !== name);
    delete world.addresses[name];
    world.bots[name] = "offline";
    return {};
  },
  run(args) {
    const name = args[args.indexOf("--name") + 1];
    const terminal = { address: `t-${name}-2`, name, cwd: `${world.home}/botz/${name}`, state: "live" };
    terminals.push(terminal);
    world.addresses[name] = terminal.address;
    world.bots[name] = nextStatus;
    return { stdout: JSON.stringify(started(terminal.address)) };
  },
};
beforeEach(async () => {
  await prepare();
  nextStatus = "idle";
  terminals = bots.map((name) => ({ address: `t-${name}`, name, cwd: `${world.home}/botz/${name}`, state: "live" }));
  Object.assign(world, {
    addresses: Object.fromEntries(bots.map((name) => [name, `t-${name}`])),
    knownAgents: [{ key: "claude", installed: true, run: ["claude"] }],
    answerHc: (args) => programs[args[0]]?.(args),
  });
  outside = new OutsideChanges();
  outside.init(cx);
  await allow("planner", "power");
});
after(cleanUp);

const look = async () => {
  await outside.follow();
  while ((await query`select 1 from bot_orders where state = 'working'`).length) await new Promise((resolve) => setTimeout(resolve, 10));
};
const orders = async () => (await query`select bot, action, author, state from bot_orders order by id`).map(Object.values);
const give = (action, bot = "writer", author = "planner") => query`insert into bot_orders (bot, action, author, reason) values (${bot}, ${action}, ${author}, 'It deletes files')`;

async function ask(caller, ...args) {
  openTerminals(caller);
  let answer;
  const asked = run(args).then((result) => (answer = result));
  while (!answer) {
    await look();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return asked;
}

test("a bot with the permission stops a working bot at once, and starts it again", async () => {
  world.bots.writer = "working";
  const stopped = await ask("planner", "stop", "writer", "--reason", "It deletes files");
  assert.deepEqual([stopped.code, stopped.stdout, stopped.stderr], [0, "writer is off.\n", ""]);
  assert.deepEqual(calls("kill").map((args) => args.at(-1)), ["t-writer"]);
  assert.deepEqual(world.notified.map(({ title, body }) => [title, body]), [["planner stopped writer", "It deletes files"]]);
  const begun = await ask("planner", "start", "writer");
  assert.deepEqual([begun.code, begun.stdout], [0, "writer is on.\n"]);
  assert.equal(calls("run").length, 1);
  assert.deepEqual(await orders(), [["writer", "stop", "planner", "done"], ["writer", "start", "planner", "done"]]);
});

test("without the permission, for itself or without a reason, nothing changes", async () => {
  openTerminals("writer");
  const refused = [await run(["stop", "planner", "--reason", "x"]), await run(["start", "planner"])];
  assert.ok(refused.every(({ code, stdout, stderr }) => code === 1 && !stdout && stderr === "writer can't start or stop bots. Only the user can allow it, in the profile of writer. Nothing was changed.\n"));
  openTerminals("planner");
  assert.equal((await run(["stop", "planner", "--reason", "x"])).stderr, "A bot can't start or stop itself. Nothing was changed.\n");
  assert.equal((await run(["stop", "writer"])).stderr, "Say why, with --reason. The user reads it. Nothing was changed.\n");
  assert.equal((await run(["stop", "nobody", "--reason", "x"])).stderr, "There is no bot named nobody. Nothing was changed.\n");
  openTerminals("nobody");
  assert.match((await run(["stop", "writer", "--reason", "x"])).stderr, /^Only a bot can change which bots are on/);
  assert.deepEqual(await orders(), []);
});

test("the app checks the permission again, and an old order does nothing", async () => {
  await give("stop");
  await refuse("planner", "power");
  assert.deepEqual(await orders(), [["writer", "stop", "planner", "dropped"]]);
  await give("stop");
  await look();
  await allow("planner", "power");
  await query`insert into bot_orders (bot, action, author, reason, created_at) values ('writer', 'stop', 'planner', 'Old', '2026-01-01T00:00:00.000Z')`;
  await look();
  assert.deepEqual((await orders()).map(([, , , state]) => state), ["dropped", "dropped", "dropped"]);
  assert.equal(calls("kill").length, 0);
});

test("when the app doesn't take the order, the command cancels it and says so", async () => {
  showLayout("other");
  openTerminals("planner");
  const { code, stderr } = await run(["stop", "writer", "--reason", "x"]);
  assert.deepEqual([code, stderr], [1, "The app did not take it, so nothing was changed. Herdr is in another layout now. The app starts and stops bots only when the user opens the bots layout.\n"]);
  await look();
  assert.deepEqual([await orders(), calls("kill").length], [[["writer", "stop", "planner", "dropped"]], 0]);
});

test("a bot that is already on or off stays so, and a question at the start is told", async () => {
  assert.equal((await ask("planner", "start", "writer")).stdout, "writer was already on.\n");
  assert.equal(calls("run").length, 0);
  await ask("planner", "stop", "writer", "--reason", "x");
  assert.equal((await ask("planner", "stop", "writer", "--reason", "x")).stdout, "writer was already off.\n");
  assert.equal(calls("kill").length, 1);
  nextStatus = "blocked";
  assert.equal((await ask("planner", "start", "writer")).stdout, "writer is on, and waits for an answer of the user in its terminal.\n");
});

test("a stop that fails is told, and the bot isn't shown as stopped", async () => {
  world.answerHc = (args) => (args[0] === "kill" ? { code: 1, stderr: "no answer" } : programs[args[0]]?.(args));
  const { code, stderr } = await ask("planner", "stop", "writer", "--reason", "x");
  assert.deepEqual([code, stderr], [1, "Couldn't stop writer: no answer\n"]);
  assert.deepEqual([world.notified, world.shared["bots.stopped"]], [[], undefined]);
});

test("a card that waits or runs in a stopped bot goes to Needs you with the reason, and doesn't open it again", async () => {
  await card();
  await card();
  await query`insert into task_runs (task, bot, state, comment, sent_at) values (1, 'writer', 'sent', '', '2026-12-01T00:00:00.000Z')`;
  assert.equal((await start("planner", 2)).code, 0);
  await give("stop");
  await look();
  const reason = "planner, a bot, asked to stop writer: It deletes files";
  assert.deepEqual([(await task(1)).problem, (await task(2)).problem], [reason, reason]);
  assert.equal((await query`select count(*) as open from task_runs where state in ('waiting', 'sent')`)[0].open, 0);
});

const turnOff = () => {
  programs.kill(["kill", "t-writer"]);
  world.hc = [];
};
const notes = async () => (await query`select state, note from bot_orders order by id`).map(Object.values);
const isOpen = () => terminals.some(({ name }) => name === "writer");
const openForCard = async () => {
  const [run] = await readOpenRuns();
  const opener = new BotOpener();
  opener.follow([run]);
  opener.absences.set("writer", 0);
  return opener.open(run, readBot("writer"));
};
const slowly = (called) => {
  world.onHc = ([name]) => (name === called ? new Promise((resolve) => setTimeout(resolve, 300)) : null);
};

test("a stop of a bot that is off also ends the card that would open it", async () => {
  turnOff();
  await card();
  assert.equal((await start("planner", 1)).code, 0);
  await give("stop");
  await look();
  assert.deepEqual([await notes(), (await task(1)).problem], [[["done", "writer was already off."]], "planner, a bot, asked to stop writer: It deletes files"]);
  assert.equal((await readOpenRuns()).length, 0);
});

test("a stop during a start closes what the start opens", async () => {
  turnOff();
  slowly("run");
  await give("start");
  await outside.follow();
  await new Promise((resolve) => setTimeout(resolve, 150));
  await give("stop");
  await look();
  assert.deepEqual([await notes(), isOpen(), calls("kill").length], [[["failed", "A stop came after this start"], ["done", "writer is off."]], false, 1]);
});

test("a stop closes a bot that a card is opening, and a card that is about to open it gives up", async () => {
  turnOff();
  await card();
  await start("planner", 1);
  slowly("run");
  const opening = openForCard();
  while (!calls("run").length) await new Promise((resolve) => setTimeout(resolve, 5));
  await give("stop");
  await look();
  await opening;
  assert.deepEqual([(await notes())[0], isOpen(), (await task(1)).problem], [["done", "writer is off."], false, "planner, a bot, asked to stop writer: It deletes files"]);
  world.hc = [];
  world.onHc = null;
  await card();
  await start("planner", 2);
  world.beforeExec = async (sql) => {
    if (!sql.includes("as is_own")) return;
    world.beforeExec = null;
    await query`update task_runs set state = 'failed' where task = 2`;
  };
  await openForCard();
  assert.deepEqual([world.beforeExec, calls("run").length], [null, 0]);
});

test("a stop closes the terminal that hc has, also when the app still shows the one from before", async () => {
  terminals = terminals.map((terminal) => (terminal.name === "writer" ? { ...terminal, address: "t-new" } : terminal));
  await give("stop");
  await look();
  assert.deepEqual([calls("kill").map((args) => args.at(-1)), isOpen(), await notes()], [["t-new"], false, [["done", "writer is off."]]]);
});

test("the chat says who stopped the bot, when and why, until it starts, and the profile keeps it", async () => {
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  const footer = () => texts(chat.footer(readBot("writer"), null, null)).join(" ");
  await give("stop");
  await look();
  assert.match(footer(), /^planner stopped writer, \d\d:\d\d: It deletes files/);
  await give("start");
  await look();
  await look();
  programs.kill(["kill", "t-writer-2"]);
  assert.equal(stopOf("writer"), null);
  assert.match(footer(), /^writer is offline/);
  const history = new OrderHistory();
  assert.equal(history.hasOrders, false);
  history.open("writer");
  await history.refresh(cx);
  assert.deepEqual(texts(history.render()).filter((text) => /^Start|^Stop/.test(text)), ["Started and stopped by bots", "Started", "Stopped"]);
  assert.match(texts(history.render()).at(-1), /^planner · \d\d:\d\d · It deletes files$/);
});

test("list says which bots are on", async () => {
  await query`delete from bot_permissions`;
  openTerminals("writer");
  mkdirSync(`${world.home}/botz/sleeper`);
  const { code, stdout } = await run(["list"]);
  assert.deepEqual([code, stdout], [0, "planner: on\nreviewer: on\nsleeper: off\nwriter: on\n"]);
});
