import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { allow, hasPermission, loadPermissions } = await import(base + "permissions.js");
const { ProfileView } = await import(base + "profile.js");
const { BotsList } = await import(base + "list.js");
const { createBot } = await import(base + "create.js");
const { loadProfiles, readProfile, saveProfile } = await import(base + "profiles.js");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    pending.push(work(cx));
  },
  timer: { every() {} },
};
const settle = async () => {
  while (pending.length) await pending.shift();
};
const bot = (name) => ({ name, folder: `${world.home}/botz/${name}`, agent: "claude", status: "idle", address: `t-${name}` });
const rows = () => query`select bot, permission from bot_permissions order by bot`;
function openProfile(name) {
  const view = new ProfileView();
  view.init(() => {});
  view.open(name, cx);
  const draw = () => find(view.render(bot(name), true, [], []), "permissions");
  return {
    view,
    shown: () => texts(draw()),
    async click(id) {
      press(draw(), id, cx);
      await settle();
    },
  };
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  ["writer", "planner"].forEach((name) => mkdirSync(`${world.home}/botz/${name}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { writer: "claude", planner: "claude" } }, bots: { writer: "idle", planner: "idle" }, hc: [], onHc: null, props: { botsRoot: "~/botz" } });
  await loadProfiles();
  await loadPermissions();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

const ofApproval = ["Record your approval", "writer can't record that you approved a card.", "Allow"];
const ofPower = ["Start and stop bots", "writer can't start or stop a bot.", "Allow"];
const ofModels = ["Change models", "writer can't change the model of a bot, not even its own.", "Allow", "Change roles and categories", "writer can't change the role or the category of a bot, not even its own.", "Allow", "Manage team notes", "writer can't edit or remove a team note, not even its own.", "Allow"];

test("the profile gives and takes the permission to manage the board, one bot at a time", async () => {
  const profile = openProfile("writer");
  assert.deepEqual(profile.shown(), ["Permissions", "Manage the board", "writer can create cards for itself, and change and move only its own.", "Allow", ...ofModels, ...ofApproval, ...ofPower]);
  await profile.click("permission-board");
  assert.deepEqual(await rows(), [{ bot: "writer", permission: "board" }]);
  assert.deepEqual(profile.shown().slice(2), ["writer can create cards for any bot, and change, assign and move any card.", "Remove", ...ofModels, ...ofApproval, ...ofPower]);
  assert.equal(openProfile("planner").shown().at(-1), "Allow");
  await profile.click("permission-board");
  assert.deepEqual(await rows(), []);
  assert.equal(profile.shown().at(-1), "Allow");
});

test("the permission to change models is another one, given and taken by itself", async () => {
  const profile = openProfile("writer");
  await profile.click("permission-models");
  assert.deepEqual(await rows(), [{ bot: "writer", permission: "models" }]);
  assert.deepEqual(profile.shown().slice(-15, -12), ["Change models", "writer can change the model and the thinking level of any bot that runs on Claude Code, Devin or Antigravity.", "Remove"]);
  assert.equal(hasPermission("writer", "board"), false);
  await profile.click("permission-models");
  assert.deepEqual(await rows(), []);
});

test("a permission that can't be saved is said, and stays as it was", async () => {
  await query`create trigger refused before insert on bot_permissions begin select raise(abort, 'no space'); end`;
  const profile = openProfile("writer");
  await profile.click("permission-board");
  assert.match(profile.shown().at(-1), /^Couldn't change the permission: .*no space/);
  assert.equal(hasPermission("writer", "board"), false);
});

test("saving the profile keeps the permission", async () => {
  await allow("writer", "board");
  await saveProfile("writer", { role: "Writes" });
  await loadPermissions();
  assert.ok(hasPermission("writer", "board"));
});

test("a new bot never starts with the permission of one that had its name", async () => {
  await allow("former", "board");
  assert.equal(await createBot("former", { agent: "claude", instructions: "x" }), null);
  await loadPermissions();
  assert.equal(hasPermission("former", "board"), false);
});

test("a bot that is deleted loses its permission, also when another comes with its name without the app", async () => {
  await allow("writer", "board");
  await allow("planner", "board");
  const list = new BotsList();
  list.names = [];
  list.loadMessages = () => loadPermissions();
  rmSync(`${world.home}/botz/writer`, { recursive: true });
  await list.load(cx);
  mkdirSync(`${world.home}/botz/writer`);
  await list.load(cx);
  assert.deepEqual(await rows(), [{ bot: "planner", permission: "board" }]);
  world.props = { botsRoot: `${world.home}/missing` };
  const forgotten = [];
  world.beforeExec = (sql) => forgotten.push(sql);
  list.loadMessages = async () => {};
  await list.load(cx);
  world.beforeExec = null;
  assert.deepEqual([Boolean(list.error), forgotten], [true, []]);
});

test("a database that is busy doesn't stop the list", async () => {
  const list = new BotsList();
  let loaded = 0;
  list.loadMessages = async () => {
    loaded += 1;
  };
  world.notified = [];
  world.beforeExec = (sql) => (sql.includes("delete from bot_permissions") ? Promise.reject(new Error("database is locked")) : null);
  await list.load(cx);
  world.beforeExec = null;
  assert.deepEqual([loaded, world.notified.map(({ body }) => body)], [1, ["database is locked"]]);
});

test("a permission is not part of what a copy or a template takes from a bot", async () => {
  await allow("writer", "board");
  await loadProfiles();
  assert.doesNotMatch(JSON.stringify(readProfile("writer")), /board|permission/);
});
