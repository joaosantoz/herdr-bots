import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const { query } = await import("../mods/bots/database.js");
const { rest } = await import("./support/rest.mjs");
const { BotsList } = await import("../mods/bots/list.js");

const root = () => `${world.home}/botz`;
const warning = () => `Couldn't open ${root()}`;
let list;
let waits;
let cx;
const contextWith = (queue) => ({ notify() {}, spawn() {}, timer: { every() {} }, sleep: (time) => new Promise((resolve) => (time === 1000 ? setTimeout(resolve, 10) : queue.push(resolve))) });
const never = () => new Promise(() => {});
const retire = (old) => ["persist", "folderChange", "loadFolder", "loadMessages"].forEach((step) => (old[step] = never));
const drawn = () => texts(list.render(cx));
const until = async (isReady) => {
  const limit = performance.now() + 10000;
  while (!isReady() && performance.now() < limit) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(isReady());
};

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${root()}/writer`, { recursive: true });
  Object.assign(world, { shared: { "bots.selected": "writer", "bots.agents": { writer: "claude" } }, bots: { writer: "idle" }, hc: [], notified: [], watchFolder: null, beforeExec: null, props: { botsRoot: "~/botz" } });
  await query`insert into bot_permissions (bot, permission) values ('writer', 'board')`;
  await query`insert into bot_profiles (bot, role) values ('writer', 'Author')`;
  waits = [];
  cx = contextWith(waits);
  list = new BotsList();
  list.init(cx);
  await list.load(cx);
});
afterEach(async () => {
  retire(list);
  await rest();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

async function unreadable(run) {
  chmodSync(root(), 0o300);
  try {
    await run();
  } finally {
    chmodSync(root(), 0o700);
  }
}

test("a folder that can't be read keeps the list, warns once and clears nothing", async () => {
  await unreadable(() => list.load(cx));
  assert.ok(drawn().includes("writer"));
  assert.equal(drawn().filter((text) => text === warning()).length, 1);
  assert.equal(world.shared["bots.selected"], "writer");
  assert.equal(world.shared["bots.unlisted"], true);
  assert.equal((await query`select count(*) as kept from bot_permissions`)[0].kept, 1);
  assert.equal((await query`select count(*) as kept from bot_profiles`)[0].kept, 1);
  assert.deepEqual(world.notified, []);
});

test("the list comes back by itself, without a change in the folder", async () => {
  list.prepare = async () => {};
  let following;
  await unreadable(async () => {
    following = list.followFolders(cx);
    await until(() => waits.length === 1);
    waits.shift()();
    await until(() => waits.length === 1);
    assert.ok(drawn().includes(warning()));
  });
  mkdirSync(`${root()}/scout`);
  waits.shift()();
  await until(() => !list.error && drawn().includes("scout") && world.shared["bots.unlisted"] === false);
  assert.ok(!drawn().includes(warning()));
  assert.ok(following);
});

test("a watch that fails doesn't end the following", async () => {
  list.prepare = async () => {};
  let fails = 1;
  world.watchFolder = () => (fails-- > 0 ? Promise.reject(new Error("forced")) : new Promise(() => {}));
  list.followFolders(cx);
  await until(() => waits.length === 1);
  waits.shift()();
  await until(() => fails < 0);
});

test("a folder with no access at all, database included, is tried again and nothing ends", async () => {
  list.prepare = async () => {};
  chmodSync(root(), 0o000);
  try {
    list.followFolders(cx);
    list.followMessages(cx);
    await until(() => waits.length >= 1);
    waits.splice(0).forEach((wake) => wake());
    await until(() => waits.length >= 1);
    assert.ok(drawn().includes(warning()));
    assert.ok(drawn().includes("writer"));
  } finally {
    chmodSync(root(), 0o700);
  }
  mkdirSync(`${root()}/scout`);
  await until(() => {
    waits.splice(0).forEach((wake) => wake());
    return drawn().includes("scout") && !drawn().includes(warning());
  });
  assert.equal((await query`select count(*) as kept from bot_permissions`)[0].kept, 1);
});

const corrupt = async (run) => {
  const path = `${root()}/bots.db`;
  renameSync(path, `${path}.kept`);
  writeFileSync(path, "not a database".repeat(100));
  try {
    await run();
  } finally {
    renameSync(`${path}.kept`, path);
  }
};

test("a database that keeps failing warns once, says why on top and waits longer each time", async () => {
  list.prepare = async () => {};
  const times = [];
  const queue = waits;
  const sleep = async (time) => {
    times.push(time);
    await new Promise((resolve) => queue.push(resolve));
  };
  await corrupt(async () => {
    list.followFolders({ ...cx, sleep });
    for (let turn = 0; turn < 6; turn += 1) {
      await until(() => waits.length === 1);
      waits.shift()();
    }
    await until(() => waits.length === 1);
    assert.ok(drawn().some((text) => text.startsWith("Couldn't read the bots:")));
    assert.ok(drawn().indexOf(drawn().find((text) => text.startsWith("Couldn't read"))) < drawn().indexOf("writer"));
  });
  assert.deepEqual(times, [2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(new Set(world.notified.map(({ title }) => title)).size, world.notified.length);
  waits.shift()();
  await until(() => !list.failures.size);
  assert.ok(!drawn().some((text) => text.startsWith("Couldn't")));
});

test("never more than one watcher of each folder, whatever fails", async () => {
  const live = new Set();
  world.watchFolder = () => {
    const watch = new Promise(() => {});
    watch.cancel = () => live.delete(watch);
    live.add(watch);
    return watch;
  };
  let reads = 0;
  let isFailing = true;
  world.beforeExec = (sql) => {
    if (!String(sql).includes("left join run_reminders")) return;
    reads += 1;
    if (isFailing) throw new Error("database is locked");
  };
  list.followMessages(cx);
  for (let turn = 0; turn < 6; turn += 1) {
    await until(() => waits.length === 1);
    assert.ok(drawn().includes("Couldn't read the bots: database is locked"));
    assert.ok(live.size <= 1, `${live.size} watchers`);
    isFailing = turn < 5;
    waits.shift()();
  }
  assert.ok(reads >= 6, `${reads} reads`);
  await until(() => !list.failures.size);
  assert.ok(live.size <= 1, `${live.size} watchers`);
  world.beforeExec = null;
});

test("messages that fail while the folder is quiet are read again", async () => {
  let fails = 2;
  const reading = list.loadMessages.bind(list);
  list.loadMessages = async (cx) => {
    if (fails-- > 0) throw new Error("database is locked");
    await reading(cx);
  };
  const tried = list.persist(cx, "messages", () => list.loadMessages(cx));
  await until(() => waits.length === 1);
  waits.shift()();
  await until(() => waits.length === 1);
  waits.shift()();
  await tried;
  assert.equal(list.failures.size, 0);
});

test("a database locked by another program for some seconds is read when it is free", async () => {
  const holder = spawn("sqlite3", [`${root()}/bots.db`]);
  holder.stdin.write("pragma locking_mode=exclusive;\nbegin exclusive;\nselect 'held';\n");
  let said = "";
  await new Promise((resolve) => holder.stdout.on("data", (data) => `${(said += data)}`.includes("held") && resolve()));
  const tried = list.persist({ ...cx, sleep: (time) => new Promise((resolve) => setTimeout(resolve, time / 4)) }, "messages", () => list.loadMessages(cx));
  try {
    await until(() => list.failures.size === 1);
  } finally {
    holder.stdin.end("commit;\n");
  }
  await tried;
  assert.equal(list.failures.size, 0);
  assert.equal((await query`select count(*) as kept from bot_permissions`)[0].kept, 1);
});

const failingWatch = () => Object.assign(Promise.reject(new Error("no watches left")), { cancel() {} });
const shown = () => drawn().find((text) => text.startsWith("Couldn't read the bots:"));

for (const [name, follow] of [
  ["the folder", (following) => list.followFolders(following)],
  ["the conversations", (following) => list.followMessages(following)],
]) {
  test(`a watcher of ${name} that keeps failing is said on top, waits longer each time and comes back`, async () => {
    list.prepare = async () => {};
    const retries = [];
    const starts = [];
    const queue = waits;
    const sleep = async (time) => {
      if (time === 1000) return new Promise((resolve) => starts.push(resolve));
      retries.push(time);
      await new Promise((resolve) => queue.push(resolve));
    };
    world.watchFolder = failingWatch;
    follow({ ...cx, sleep });
    for (let turn = 0; turn < 5; turn += 1) {
      await until(() => waits.length === 1);
      assert.equal(shown(), "Couldn't read the bots: no watches left");
      waits.shift()();
    }
    await until(() => waits.length === 1);
    assert.deepEqual(retries, [2000, 4000, 8000, 16000, 30000, 30000]);
    starts.length = 0;
    world.watchFolder = null;
    waits.shift()();
    await until(() => starts.length === 1);
    assert.ok(shown());
    starts.shift()();
    await until(() => !shown());
  });
}

test("with two problems the text shows the newest one", () => {
  list.fail("folders", "first", cx);
  list.fail("watch", "second", cx);
  assert.equal(shown(), "Couldn't read the bots: second");
  list.fail("folders", "third", cx);
  assert.equal(shown(), "Couldn't read the bots: third");
});

test("a reading that fails after the watcher started keeps the reason and the longer wait", async () => {
  let fail;
  world.beforeExec = (sql) => String(sql).includes("left join run_reminders") && new Promise((_resolve, reject) => (fail = reject));
  const retries = [];
  const sleep = async (time) => {
    if (time === 1000) return;
    retries.push(time);
    await new Promise((resolve) => waits.push(resolve));
  };
  list.persist = async () => {};
  list.followMessages({ ...cx, sleep });
  for (let turn = 0; turn < 3; turn += 1) {
    await until(() => fail);
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (turn) assert.ok(shown());
    fail(new Error("database is locked"));
    fail = null;
    await until(() => waits.length === 1);
    waits.shift()();
  }
  assert.deepEqual(retries, [2000, 4000, 8000]);
  world.beforeExec = null;
});
