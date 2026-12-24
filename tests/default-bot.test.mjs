import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const { query } = await import("../mods/bots/database.js");
const { CreateDialog, addRecruiter } = await import("../mods/bots/create.js");
const { BotsList } = await import("../mods/bots/list.js");

const folder = () => `${world.home}/botz/bot-resources`;
const cx = { notify() {}, spawn() {}, timer: { every() {} } };
const claude = { key: "claude", name: "Claude Code", installed: true, run: ["claude"] };
const droid = { key: "droid", name: "Droid", installed: true, run: ["droid"] };

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz`, { recursive: true });
  Object.assign(world, {
    shared: {},
    bots: {},
    hc: [],
    notified: [],
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
    knownAgents: [{ ...claude, installed: false }, droid],
    writeTextFile: (path, text) => writeFileSync(path, text),
  });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("Bot Resources is created with an installed agent, and is not started", async () => {
  await addRecruiter();
  assert.match(readFileSync(`${folder()}/AGENTS.md`, "utf8"), /^# bot-resources\n[\s\S]*## Interview/);
  assert.equal(readFileSync(`${folder()}/CLAUDE.md`, "utf8"), "@AGENTS.md\n@MEMORY.md\n");
  assert.equal(readFileSync(`${folder()}/MEMORY.md`, "utf8"), "");
  assert.deepEqual(await query`select name, agent from bots`, [{ name: "bot-resources", agent: "droid" }]);
  assert.deepEqual(await query`select role from bot_profiles where bot = 'bot-resources'`, [{ role: "CBRO" }]);
  assert.deepEqual(world.hc, []);
  assert.equal(world.shared["bots.selected"], undefined);
});

test("it is created once, even with two windows, and does not come back after it is deleted", async () => {
  await Promise.all([addRecruiter(), addRecruiter()]);
  assert.ok(existsSync(`${folder()}/AGENTS.md`));
  rmSync(folder(), { recursive: true });
  await addRecruiter();
  assert.equal(existsSync(folder()), false);
});

test("a bot that already has the name is not changed", async () => {
  mkdirSync(folder());
  writeFileSync(`${folder()}/AGENTS.md`, "mine");
  await addRecruiter();
  assert.equal(readFileSync(`${folder()}/AGENTS.md`, "utf8"), "mine");
  assert.deepEqual(await query`select * from bots`, []);
});

test("without an installed agent it waits for the next time", async () => {
  world.knownAgents = [];
  await addRecruiter();
  assert.equal(existsSync(folder()), false);
  world.knownAgents = [claude];
  await addRecruiter();
  assert.ok(existsSync(folder()));
});

test("the list opens with it, and a failure is shown and tried again", async () => {
  const open = async () => {
    const list = new BotsList();
    list.init(cx);
    let loaded;
    const done = new Promise((resolve) => (loaded = resolve));
    list.load = async (cx) => {
      await BotsList.prototype.load.call(list, cx);
      loaded();
    };
    list.followFolders(cx);
    await done;
    return list;
  };
  world.writeTextFile = () => {
    throw new Error("disk full");
  };
  assert.deepEqual((await open()).names, []);
  assert.deepEqual(world.notified.map((notice) => [notice.title, notice.body]), [["Couldn't create Bot Resources", "Couldn't save the bot: disk full"]]);
  world.writeTextFile = (path, text) => writeFileSync(path, text);
  assert.deepEqual((await open()).names, ["bot-resources"]);
  assert.equal(world.shared["bots.selected"], "bot-resources");
});

test("New bot no longer suggests it", () => {
  const dialog = new CreateDialog();
  dialog.init(cx);
  dialog.forms.bot.agent = "claude";
  assert.doesNotMatch(texts(dialog.render()).join("\n"), /Suggestion|Bot Resources/);
});

test("New bot says that no agent is installed also after a name is typed, and one that is found takes it away", async () => {
  const open = async () => {
    const works = [];
    const typing = { ...cx, spawn: (work) => works.push(work(typing)) };
    const dialog = new CreateDialog();
    dialog.init(typing);
    await Promise.all(works);
    dialog.forms.bot.name.type("scout", typing);
    return texts(dialog.render()).join("\n");
  };
  world.knownAgents = [];
  assert.match(await open(), /No agent is installed on this computer/);
  world.knownAgents = [claude];
  assert.doesNotMatch(await open(), /No agent is installed/);
});
