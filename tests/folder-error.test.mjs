import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const { query } = await import("../mods/bots/database.js");
const { BotsList } = await import("../mods/bots/list.js");

const root = () => `${world.home}/botz`;
const warning = () => `Couldn't open ${root()}`;
let list;
let waits;
const cx = { notify() {}, spawn() {}, timer: { every() {} }, sleep: () => new Promise((resolve) => waits.push(resolve)) };
const drawn = () => texts(list.render(cx));
const until = async (isReady) => {
  const limit = performance.now() + 10000;
  while (!isReady() && performance.now() < limit) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(isReady());
};

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${root()}/writer`, { recursive: true });
  Object.assign(world, { shared: { "bots.selected": "writer", "bots.agents": { writer: "claude" } }, bots: { writer: "idle" }, hc: [], notified: [], watchFolder: null, props: { botsRoot: "~/botz" } });
  await query`insert into bot_permissions (bot, permission) values ('writer', 'board')`;
  await query`insert into bot_profiles (bot, role) values ('writer', 'Author')`;
  waits = [];
  list = new BotsList();
  list.init(cx);
  await list.load(cx);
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
  waits.splice(0).forEach((wake) => wake());
  await until(() => drawn().includes("scout") && !drawn().includes(warning()));
  assert.equal((await query`select count(*) as kept from bot_permissions`)[0].kept, 1);
});

test("a first reading that fails leaves the agents of the bots", async () => {
  world.shared["bots.agents"] = { writer: "claude" };
  list = new BotsList();
  list.init(cx);
  await unreadable(() => list.load(cx));
  assert.deepEqual(world.shared["bots.agents"], { writer: "claude" });
});
