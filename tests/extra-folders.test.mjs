import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { createBot } = await import(base + "create.js");
const { query } = await import(base + "database.js");
const { addFolder, extraFolders, loadExtraFolders } = await import(base + "extra-folders.js");
const { BotsList } = await import(base + "list.js");
const { ProfileView } = await import(base + "profile.js");
const { loadProfiles } = await import(base + "profiles.js");
const { newBot } = await import(base + "returning-bots.js");
const { readBot, startBot } = await import(base + "team.js");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    pending.push(work(cx));
  },
  timer: { every() {} },
};
const quiet = { ...cx, spawn() {} };
const settle = async () => {
  while (pending.length) await pending.shift();
};
const inHome = (path) => `${world.home}/${path}`;
const rows = async () => (await query`select bot, path from bot_extra_folders order by bot, path`).map(({ bot, path }) => `${bot} ${path.replace(world.home, "~")}`);

function opens([command, ...options]) {
  if (command !== "run") return null;
  const name = options[options.indexOf("--name") + 1];
  world.bots[name] = "idle";
  return { stdout: JSON.stringify({ address: `t-${name}` }) };
}

async function started(name = "writer") {
  Object.assign(world, { bots: {}, hc: [], notified: [] });
  await startBot(readBot(name));
  const run = world.hc.find(([command]) => command === "run");
  return run.slice(run.lastIndexOf("--") + 1).join(" ");
}

function openProfile(agent = "antigravity") {
  const view = new ProfileView();
  view.init(() => {});
  view.open("writer", cx);
  const draw = () => find(view.render({ name: "writer", folder: inHome("botz/writer"), agent, status: "idle", address: "t-writer" }, true, [], []), "extra-folders");
  return {
    draw,
    type: (text) => view.folders.path.set_value(text),
    typed: () => view.folders.path.value(),
    async click(id) {
      press(draw(), id, cx);
      await settle();
    },
  };
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  ["botz/writer", "botz/planner", "site/pages", "other", ".ssh", "Library/Mail"].forEach((path) => mkdirSync(inHome(path), { recursive: true }));
  const agentsNow = { writer: "antigravity", planner: "claude" };
  Object.assign(world, { shared: { "bots.agents": agentsNow }, bots: {}, hc: [], notified: [], answerHc: opens, props: { botsRoot: "~/botz" }, knownAgents: ["antigravity", "claude"].map((key) => ({ key, run: [key], installed: true })) });
  for (const [name, agent] of Object.entries(agentsNow)) await query`insert or replace into bots (name, agent) values (${name}, ${agent})`;
  await loadProfiles();
  await loadExtraFolders();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a bot on Antigravity opens with the folders that the user added", async () => {
  assert.equal(await started(), "antigravity --mode accept-edits");
  await addFolder("writer", " ~/site/ ");
  await addFolder("writer", inHome("other"));
  assert.deepEqual(extraFolders("writer"), [inHome("other"), inHome("site")]);
  assert.equal(await started(), `antigravity --mode accept-edits --add-dir ${inHome("other")} --add-dir ${inHome("site")}`);
  assert.deepEqual(world.notified, []);
});

test("another agent, and another bot, never get them", async () => {
  await addFolder("writer", "~/site");
  await addFolder("planner", "~/site");
  assert.doesNotMatch(await started("planner"), /add-dir/);
  await query`update bots set agent = 'antigravity' where name = 'planner'`;
  await query`delete from bot_extra_folders where bot = 'planner'`;
  assert.doesNotMatch(await started("planner"), /add-dir/);
});

for (const [typed, reason] of [
  ["site", /whole path/],
  ["~/missing", /no folder there/],
  ["~", /not the home folder itself/],
  ["/", /inside your home folder/],
  ["/usr", /inside your home folder/],
  ["~/site/../..", /inside your home folder/],
  ["~/.ssh", /Hidden folders/],
  ["~/Library", /Hidden folders/],
  ["~/Library/Mail", /Hidden folders/],
  ["~/botz", /other bots/],
  ["~/BOTZ", /other bots/],
  ["~/botz/planner", /other bots/],
  ["~/link", /Hidden folders/],
]) {
  test(`the folder ${typed} is refused`, async () => {
    mkdirSync(inHome("BOTZ"), { recursive: true });
    symlinkSync(inHome(".ssh"), inHome("link"));
    await assert.rejects(addFolder("writer", typed), reason);
    assert.deepEqual(await rows(), []);
  });
}

test("a folder that holds the one of the bots is refused", async () => {
  mkdirSync(inHome("work/team/writer"), { recursive: true });
  world.props = { botsRoot: "~/work/team" };
  await assert.rejects(addFolder("writer", "~/work"), /other bots/);
});

test("a folder that became a link, or is gone, is left out and said", async () => {
  await addFolder("writer", "~/site");
  await addFolder("writer", "~/other");
  renameSync(inHome("site"), inHome("moved"));
  symlinkSync(inHome(".ssh"), inHome("site"));
  assert.equal(await started(), `antigravity --mode accept-edits --add-dir ${inHome("other")}`);
  assert.match(world.notified[0].title, /without a folder/);
  assert.match(world.notified[0].body, /\/site$/);
  rmSync(inHome("other"), { recursive: true });
  assert.equal(await started(), "antigravity --mode accept-edits");
});

test("a folder that is not allowed is left out, also when it is already saved", async () => {
  await query`insert into bot_extra_folders (bot, path) values ('writer', ${inHome(".ssh")})`;
  assert.equal(await started(), "antigravity --mode accept-edits");
  assert.match(world.notified[0].body, /\/\.ssh$/);
});

test("the profile adds and removes a folder, and says why one is refused", async () => {
  const profile = openProfile();
  profile.type("~/site");
  await profile.click("add-folder");
  assert.deepEqual([await rows(), profile.typed()], [["writer ~/site"], ""]);
  assert.ok(texts(profile.draw()).includes("~/site"));
  profile.type("~/.ssh");
  await profile.click("add-folder");
  assert.match(texts(profile.draw()).at(-1), /^Couldn't change the folders: Hidden folders/);
  assert.equal(profile.typed(), "~/.ssh");
  await profile.click("remove-folder-0");
  assert.deepEqual(await rows(), []);
  assert.ok(!openProfile("claude").draw());
});

test("a new bot never starts with the folders of one that had its name", async () => {
  await addFolder("former", "~/site");
  assert.equal(await createBot("former", { agent: "antigravity", instructions: "x" }), null);
  assert.deepEqual(await rows(), []);
  await addFolder("writer", "~/site");
  await newBot("writer");
  assert.deepEqual([await rows(), extraFolders("writer")], [[], []]);
});

test("a bot that is deleted loses its folders, and the list reads them", async () => {
  await addFolder("writer", "~/site");
  await addFolder("planner", "~/site");
  world.shared["bots.extraFolders"] = {};
  const list = new BotsList();
  list.init(quiet);
  list.names = ["planner", "writer"];
  await list.loadMessages(quiet);
  assert.deepEqual(extraFolders("writer"), [inHome("site")]);
  list.names = ["planner"];
  await list.forgetMissing();
  assert.deepEqual(await rows(), ["planner ~/site"]);
});
