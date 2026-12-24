import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const b = "../mods/bots/";
const { query } = await import(b + "database.js");
const t = await import(b + "tasks.js");
const r = await import(b + "rooms.js");
const { Alerts } = await import(b + "alerts.js");
const { Waiting } = await import(b + "waiting.js");
const { Preferences } = await import(b + "preferences.js");
const { BotsList } = await import(b + "list.js");
let sent;
beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz`, { recursive: true });
  sent = [];
  Object.assign(world, {
    shared: { layout: "bots", "bots.agents": { editor: "claude", reviewer: "droid", tester: "devin" }, "bots.selected": "editor" },
    bots: { editor: "idle", reviewer: "idle", tester: "idle" },
    since: {},
    window: { visible: false },
    notified: [],
    opened: [],
    osascript: async (args) => {
      sent.push(args.slice(args.indexOf("--") + 1));
      return { code: 0, stdout: "", stderr: "" };
    },
  });
});
after(() => rmSync(world.home, { recursive: true, force: true }));
const jobs = [];
const cx = {
  spawn: (run) => {
    jobs.push(run(cx));
  },
  notify() {},
  timer: { every() {}, after() {} },
};
const settle = async () => {
  while (jobs.length) await jobs.shift();
};
const ticks = async (alerts, count = 3) => {
  for (let i = 0; i < count; i += 1) {
    alerts.follow(cx);
    await settle();
  }
};
const start = async () => {
  const alerts = new Alerts(new Waiting());
  await ticks(alerts);
  return alerts;
};
const block = (name) => {
  world.bots[name] = "blocked";
  world.since[name] = Date.now() + 5;
};
const runOf = async (task) => (await query`select id, bot from task_runs where task = ${String(task)} order by id desc limit 1`)[0];
const begin = async (id, bot) => {
  await t.createTask({ title: "SECRET", details: "SECRET", bot });
  await t.startTask(id, "todo");
  const run = await runOf(id);
  await t.claimRun(run);
  await t.markSent(run.id);
  return run;
};
const failedAnswer = async (room) => {
  const [{ id }] = await query`select max(id) as id from room_deliveries where room = ${room}`;
  await r.claimDelivery({ id, bot: "editor" });
  await r.changeDelivery(id, "failed");
  return id;
};

test("each agent's question alerts once, names only bot and kind", async () => {
  const alerts = await start();
  assert.equal(sent.length, 0);
  for (const name of ["reviewer", "tester", "editor"]) {
    block(name);
    await ticks(alerts);
  }
  assert.deepEqual(
    sent,
    ["reviewer", "tester", "editor"].map((name) => ["Herdr bots", `${name} needs a permission or an answer`]),
  );
  world.bots.reviewer = "working";
  await ticks(alerts);
  world.since.reviewer = Date.now() + 50;
  world.bots.reviewer = "blocked";
  await ticks(alerts);
  assert.equal(sent.length, 4);
});
test("a screen that waits in a terminal alerts once, and not beside the notice of the same terminal", async () => {
  const alerts = await start();
  alerts.startedAt = Date.now() - 200000;
  const since = Date.now() + 5;
  Object.assign(world, { addresses: { editor: "t1" } });
  Object.assign(world.shared, {
    "bots.hidden": { editor: { address: "t1", since } },
    "bots.texts": { editor: { address: "t1", hasText: false, looks: 3, since: Date.now() - 100000, until: Date.now() + 30000, nextLook: Date.now() + 5000 } },
  });
  await ticks(alerts, 5);
  world.addresses = null;
  assert.deepEqual(sent.map(([, body]) => body), ["editor has a screen open in its terminal that waits for you"]);
});

test("arrivals together share one alert, long lists are cut", async () => {
  const alerts = await start();
  block("editor");
  block("reviewer");
  block("tester");
  const one = await begin(1, "builder");
  const two = await begin(2, "designer");
  await t.failRun(one.id, "SECRET");
  await t.finishRun(two.id, "SECRET");
  world.bots.builder = "idle";
  world.bots.designer = "idle";
  await ticks(alerts, 6);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "Herdr bots (5)");
  assert.match(sent[0][1], /and 1 more$/);
  assert.doesNotMatch(sent[0].join(), /SECRET/);
});
test("nothing for what already waited, nothing again after a reload", async () => {
  world.bots.editor = "blocked";
  world.since.editor = Date.now() - 1000;
  const run = await begin(1, "reviewer");
  await t.failRun(run.id, "x");
  const alerts = await start();
  await ticks(alerts, 5);
  assert.equal(sent.length, 0);
  block("tester");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  await new Promise((done) => setTimeout(done, 10));
  await ticks(await start(), 5);
  assert.equal(sent.length, 1);
});
test("a bot that appears blocked while the app is still opening is old", async () => {
  world.bots = {};
  const since = Date.now() - 5000;
  const alerts = await start();
  world.bots.editor = "blocked";
  world.since.editor = since;
  world.bots.reviewer = "blocked";
  await ticks(alerts, 5);
  assert.equal(sent.length, 0);
});
test("a state that lasts less than one tick stays quiet", async () => {
  const alerts = await start();
  block("reviewer");
  await ticks(alerts, 1);
  world.bots.reviewer = "working";
  await ticks(alerts, 3);
  assert.equal(sent.length, 0);
});
test("what is on screen never alerts, not even later", async () => {
  const alerts = await start();
  world.window = { visible: true };
  block("editor");
  await ticks(alerts);
  world.window = { visible: false };
  await ticks(alerts);
  assert.equal(sent.length, 0);
  world.window = { visible: true };
  block("reviewer");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  world.shared["bots.view"] = "inbox";
  block("tester");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  world.window = { visible: false };
  world.since.tester += 20;
  await ticks(alerts);
  assert.equal(sent.length, 2);
});
test("room answers: alert, then again only after another failure, quiet in the open room", async () => {
  await r.createRoom("room-secret", ["editor", "reviewer"]);
  world.shared["bots.rooms"] = { "room-secret": ["editor", "reviewer"] };
  const alerts = await start();
  await r.postMessage("room-secret", "", "SECRET", 0, ["editor"]);
  const id = await failedAnswer("room-secret");
  await ticks(alerts, 5);
  assert.deepEqual(sent, [["Herdr bots", "editor didn't answer in a room"]]);
  await r.changeDelivery(id, "waiting");
  await ticks(alerts);
  await new Promise((done) => setTimeout(done, 5));
  await failedAnswer("room-secret");
  await ticks(alerts);
  assert.equal(sent.length, 2);
  world.window = { visible: true };
  world.shared["bots.selected"] = "#room-secret";
  await r.changeDelivery(id, "waiting");
  await failedAnswer("room-secret");
  await ticks(alerts);
  assert.equal(sent.length, 2);
});
test("tasks: finished by the bot alerts, marked by the user or a subtask does not", async () => {
  const alerts = await start();
  const run = await begin(1, "reviewer");
  await ticks(alerts);
  await t.finishRun(run.id, "SECRET");
  await ticks(alerts, 5);
  assert.deepEqual(sent, [["Herdr bots", "reviewer finished a task"]]);
  await t.moveTask(1, "done", "todo");
  await ticks(alerts);
  await t.moveTask(1, "todo", "done");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  await t.createTask({ title: "x", details: "", bot: "reviewer" });
  await t.moveTask(2, "todo", "done");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  const part = await begin(3, "reviewer");
  await query`insert into delegations (id, task, state) values (9, 1, 'working')`;
  await query`insert into subtasks values (3, 9, 0)`;
  await t.finishRun(part.id, "x");
  await ticks(alerts);
  assert.equal(sent.length, 1);
});
test("an old finished task marked done again stays quiet after a restart", async () => {
  const run = await begin(1, "reviewer");
  await t.finishRun(run.id, "x");
  await t.moveTask(1, "done", "todo");
  await new Promise((done) => setTimeout(done, 5));
  const alerts = await start();
  await t.moveTask(1, "todo", "done");
  await ticks(alerts);
  assert.equal(sent.length, 0);
});
test("the finished task alerts with the inbox open but not with the board open", async () => {
  const alerts = await start();
  world.window = { visible: true };
  world.shared["bots.view"] = "board";
  const one = await begin(1, "reviewer");
  await t.finishRun(one.id, "x");
  await ticks(alerts);
  assert.equal(sent.length, 0);
  world.shared["bots.view"] = "inbox";
  const two = await begin(2, "reviewer");
  await t.finishRun(two.id, "x");
  await ticks(alerts);
  assert.equal(sent.length, 1);
});
test("the Inbox beside the chat adds what is on screen, and over the chat it hides the chat", async () => {
  const alerts = await start();
  world.window = { visible: true };
  Object.assign(world.shared, { "bots.view": "board", "bots.inbox": true, "bots.inboxCovers": false });
  block("editor");
  const one = await begin(1, "reviewer");
  await t.finishRun(one.id, "x");
  await ticks(alerts);
  assert.equal(sent.length, 0);
  world.shared["bots.inboxCovers"] = true;
  const two = await begin(2, "reviewer");
  await t.finishRun(two.id, "x");
  await ticks(alerts);
  assert.equal(sent.length, 1);
  world.shared["bots.expanded"] = true;
  block("tester");
  await ticks(alerts);
  assert.equal(sent.length, 2);
});
test("switch: on by default, off is quiet, turning it on does not bring old ones", async () => {
  const settings = new Preferences();
  const view = settings.render(cx);
  assert.notEqual(world.shared["bots.alerts"], false);
  press(view, "alerts-off", cx);
  assert.equal(world.shared["bots.alerts"], false);
  const alerts = await start();
  block("reviewer");
  await ticks(alerts);
  assert.equal(sent.length, 0);
  press(view, "alerts-on", cx);
  await ticks(alerts);
  assert.equal(sent.length, 0);
  block("tester");
  await ticks(alerts);
  assert.equal(sent.length, 1);
});
test("text is passed as arguments, a strange name can't add lines, a failure shows inside Herdr", async () => {
  let args;
  world.osascript = async (given) => {
    args = given;
    return { code: 1, stderr: "denied" };
  };
  const name = `-e "x"\n$(id) ${"z".repeat(80)}`;
  world.shared["bots.agents"][name] = "claude";
  const alerts = await start();
  block(name);
  await ticks(alerts);
  assert.equal(args.length, 9);
  assert.equal(args[6], "--");
  assert.equal(args[8].split("\n").length, 1);
  assert.ok(args[8].length < 80);
  assert.equal(world.notified.length, 1);
});
test("the list drives the alerts from its own timer, without a render", async () => {
  const timers = [];
  const list = new BotsList();
  list.init({ ...cx, spawn() {}, timer: { every: (ms, run) => timers.push([ms, run]) } });
  const tick = async () => {
    timers.find(([ms]) => ms === 1500)[1](cx);
    await settle();
  };
  await tick();
  await tick();
  block("reviewer");
  await tick();
  await tick();
  assert.equal(sent.length, 1);
});

test("the Inbox on the screen doesn't hide the notice of a terminal that can't be read", async () => {
  const alerts = await start();
  alerts.startedAt = Date.now() - 200000;
  Object.assign(world, { window: { visible: true } });
  Object.assign(world.shared, { "bots.view": "board", "bots.inbox": true, "bots.inboxCovers": false });
  world.shared["bots.texts"] = { editor: { address: "t-editor", hasText: false, looks: 9, since: Date.now() - 61000, nextLook: Date.now() + 5000, until: Date.now() + 8000 } };
  await ticks(alerts);
  assert.equal(sent.length, 1);
});

test("a terminal that can't be read for a minute is told once in each wait, only with the alerts on", async () => {
  const alerts = await start();
  const wait = (since) => {
    world.shared["bots.texts"] = { editor: { address: "t-editor", hasText: false, looks: 9, since, nextLook: Date.now() + 5000, until: Date.now() + 8000 } };
  };
  alerts.startedAt = Date.now() - 200000;
  wait(Date.now() - 30000);
  await ticks(alerts);
  assert.deepEqual(sent, []);
  const first = Date.now() - 61000;
  wait(first);
  await ticks(alerts);
  wait(first);
  await ticks(alerts);
  assert.deepEqual(sent, [["Herdr bots", "editor waits: the text box in its terminal isn't visible"]]);
  world.shared["bots.texts"] = {};
  await ticks(alerts);
  wait(Date.now() - 62000);
  await ticks(alerts);
  assert.equal(sent.length, 2);
  world.shared["bots.alerts"] = false;
  wait(Date.now() - 63000);
  await ticks(alerts);
  assert.equal(sent.length, 2);
});

const expand = (selected = "editor") => Object.assign(world.shared, { "bots.expanded": true, "bots.selected": selected, "bots.view": "chat" });
const finish = async (id, bot) => {
  const run = await begin(id, bot);
  await t.finishRun(run.id, "done");
  world.bots[bot] = "idle";
};

test("with the terminal expanded, a finished task of the selected bot or of another one alerts", async () => {
  world.window = { visible: true };
  expand();
  const alerts = await start();
  await finish(1, "editor");
  await ticks(alerts);
  await finish(2, "reviewer");
  await ticks(alerts);
  assert.deepEqual(sent.map(([, body]) => body), ["editor finished a task", "reviewer finished a task"]);
});

test("with the terminal expanded, only the permission in the terminal that is shown stays quiet", async () => {
  world.window = { visible: true };
  expand();
  const alerts = await start();
  block("editor");
  await ticks(alerts);
  assert.equal(sent.length, 0);
  block("reviewer");
  await ticks(alerts);
  assert.deepEqual(sent.map(([, body]) => body), ["reviewer needs a permission or an answer"]);
});

test("with the terminal expanded and a room selected, no terminal is shown and the permission of a member alerts", async () => {
  world.window = { visible: true };
  await r.createRoom("one", ["editor", "reviewer"]);
  await r.readRooms();
  expand("#one");
  const alerts = await start();
  block("editor");
  await ticks(alerts);
  assert.equal(sent.length, 1);
});

test("with the terminal expanded, a new reply stays unread until the chat is back", () => {
  world.window = { visible: true };
  const list = Object.create(BotsList.prototype);
  const conversation = (seconds) => [{ name: "editor", last: { time: new Date(1e12 + seconds * 1000).toISOString() } }];
  list.last = { editor: {} };
  list.readTimes(conversation(1));
  expand();
  assert.equal(list.readTimes(conversation(2)).editor, Date.parse(conversation(1)[0].last.time));
  world.shared["bots.expanded"] = false;
  assert.equal(list.readTimes(conversation(2)).editor, Date.parse(conversation(2)[0].last.time));
});

test("a bot that starts silent gives an alert only when a restart can't solve it", async () => {
  Object.assign(world, { addresses: { editor: "t-editor" }, apps: { editor: "herdr-bots" } });
  const alerts = await start();
  world.bots.editor = "working";
  world.since.editor = Date.now() + 5;
  world.shared["bots.stuck"] = ["t-editor"];
  await ticks(alerts);
  assert.deepEqual(sent, []);
  world.shared["bots.silent"] = { editor: { address: "t-editor", restarted: false, draft: "none", looks: 3 } };
  await ticks(alerts);
  assert.deepEqual(sent, []);
  world.shared["bots.silent"] = { editor: { address: "t-editor", restarted: false, draft: "unknown", looks: 2 } };
  await ticks(alerts);
  assert.deepEqual(sent, [["Herdr bots", "editor needs a permission or an answer"]]);
  Object.assign(world, { addresses: null, apps: null });
});
