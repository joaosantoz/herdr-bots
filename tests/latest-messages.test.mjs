import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { LatestMessages } = await import("../mods/bots/latest-messages.js");
const { readBot } = await import("../mods/bots/team.js");
const { query } = await import("../mods/bots/database.js");

const names = ["editor", "scout"];
const project = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const droidFolder = (bot) => `${world.home}/.factory/sessions/${`${world.home}/botz/${bot}`.replaceAll("/", "-")}`;
let latest;
let shown;
let records;

function line(text) {
  records += 1;
  const time = new Date(Date.UTC(2026, 11, 1) + records * 1000).toISOString();
  return `${JSON.stringify({ type: "assistant", uuid: `record-${records}`, timestamp: time, message: { id: `m${records}`, content: [{ type: "text", text }], stop_reason: "end_turn" } })}\n`;
}

const write = (bot, text, file = "s") => appendFileSync(`${project(bot)}/${file}.jsonl`, line(text));

async function read() {
  const reads = [];
  latest.readLast = async (bot) => {
    reads.push(bot.name);
    return LatestMessages.prototype.readLast.call(latest, bot);
  };
  shown = await latest.read(names.map(readBot));
  return reads;
}

const texts = () => names.map((name) => shown[name]?.text);

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  names.forEach((name) => {
    mkdirSync(`${world.home}/botz/${name}`, { recursive: true });
    mkdirSync(project(name), { recursive: true });
  });
  Object.assign(world, { shared: { "bots.agents": { editor: "claude", scout: "claude" } }, bots: { editor: "idle", scout: "idle" }, hc: [], props: { botsRoot: "~/botz" } });
  latest = new LatestMessages();
  shown = {};
  records = 0;
  write("editor", "old editor");
  write("scout", "old scout");
  assert.deepEqual(await read(), names);
  assert.deepEqual(texts(), ["old editor", "old scout"]);
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("only the bot that wrote is read, and the others keep their message", async () => {
  write("scout", "new scout");
  assert.deepEqual(await read(), ["scout"]);
  assert.deepEqual(texts(), ["old editor", "new scout"]);
  assert.deepEqual(await read(), []);
  assert.deepEqual(texts(), ["old editor", "new scout"]);
});

test("a new conversation is read, also when only its name is new", async () => {
  write("editor", "after the card", "second");
  assert.deepEqual(await read(), ["editor"]);
  assert.deepEqual(texts()[0], "after the card");
  renameSync(`${project("editor")}/second.jsonl`, `${project("editor")}/third.jsonl`);
  assert.deepEqual(await read(), ["editor"]);
});

test("a file replaced by another of the same size and date is read", async () => {
  const path = `${project("editor")}/s.jsonl`;
  const { atime, mtime } = statSync(path);
  records -= 2;
  writeFileSync(`${path}.new`, line("new editor"));
  renameSync(`${path}.new`, path);
  utimesSync(path, atime, mtime);
  records += 1;
  assert.deepEqual(await read(), ["editor"]);
});

test("a file of another folder reads nobody", async () => {
  mkdirSync(`${project("editor")}-old`, { recursive: true });
  appendFileSync(`${project("editor")}-old/s.jsonl`, line("not mine"));
  assert.deepEqual(await read(), []);
});

test("a new birth is read, and hides what came before it", async () => {
  writeFileSync(`${world.home}/botz/editor/.herdr-bot.json`, JSON.stringify({ id: "a", created_at: new Date(Date.UTC(2026, 11, 2)).toISOString() }));
  assert.deepEqual(await read(), ["editor"]);
  assert.deepEqual(texts(), [undefined, "old scout"]);
});

test("a bot that leaves the list and comes back is read again", async () => {
  const both = [...names];
  names.pop();
  await read();
  names.splice(0, names.length, ...both);
  assert.deepEqual(await read(), ["scout"]);
  assert.deepEqual(texts(), ["old editor", "old scout"]);
});

test("a change of agent and the files of Droid are read", async () => {
  world.shared["bots.agents"].scout = "droid";
  assert.deepEqual(await read(), ["scout"]);
  mkdirSync(droidFolder("scout"), { recursive: true });
  appendFileSync(`${droidFolder("scout")}/one.jsonl`, "{}\n");
  assert.deepEqual(await read(), ["scout"]);
});

test("the conversations of Antigravity are read when they change", async () => {
  world.shared["bots.agents"].scout = "antigravity";
  await query`insert or replace into bots (name, agent) values ('scout', 'antigravity')`;
  await read();
  const root = `${world.home}/.gemini/antigravity-cli`;
  const logs = `${root}/brain/11-22/.system_generated/logs`;
  mkdirSync(logs, { recursive: true });
  const say = (index, content) => appendFileSync(`${logs}/transcript_full.jsonl`, `${JSON.stringify({ step_index: index, type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-25T10:00:00Z", content })}\n`);
  say(1, "Hello");
  appendFileSync(`${root}/history.jsonl`, `${JSON.stringify({ display: "hi", timestamp: 1, workspace: `${world.home}/botz/scout`, conversationId: "11-22" })}\n`);
  assert.deepEqual([await read(), texts()[1]], [["scout"], "Hello"]);
  assert.deepEqual(await read(), []);
  say(2, "Bye");
  assert.deepEqual([await read(), texts()[1]], [["scout"], "Bye"]);
});

test("the database of Devin reads only the bots of Devin, and one that works is always read", async () => {
  world.shared["bots.agents"].scout = "devin";
  await read();
  const folder = `${world.home}/.local/share/devin/cli`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/sessions.db-wal`, "changed");
  assert.deepEqual(await read(), ["scout"]);
  assert.deepEqual(await read(), []);
  world.bots.scout = "working";
  assert.deepEqual(await read(), ["scout"]);
  assert.deepEqual(await read(), ["scout"]);
});

test("everyone is read when the files can't be compared", async () => {
  const { diskOf } = world;
  world.diskOf = "broken(";
  const reads = [await read(), await read()];
  world.diskOf = diskOf;
  assert.deepEqual(reads, [names, names]);
  assert.deepEqual(await read(), names);
});

test("a reading that fails is tried again", async () => {
  write("editor", "new editor");
  latest.readLast = async () => {
    throw new Error("no");
  };
  await assert.rejects(latest.read(names.map(readBot)));
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});

test("the size and the date count alone", async () => {
  const path = `${project("editor")}/s.jsonl`;
  const { atime, mtime } = statSync(path);
  appendFileSync(path, "\n");
  utimesSync(path, atime, mtime);
  assert.deepEqual(await read(), ["editor"]);
  utimesSync(path, atime, new Date(mtime.getTime() + 5000));
  assert.deepEqual(await read(), ["editor"]);
});

test("another process in the terminal is read, because it may have another conversation", async () => {
  world.pids = { editor: 41 };
  await read();
  world.pids = { editor: 42 };
  const reads = await read();
  world.pids = {};
  assert.deepEqual(reads, ["editor"]);
});

test("a reading that is thrown away reads again, so what it saw isn't lost", async () => {
  const real = LatestMessages.prototype.readLast;
  const gates = [];
  latest.readLast = async (bot) => {
    const before = gates.length;
    if (before < 2) await new Promise((resolve) => gates.push(resolve));
    return real.call(latest, bot);
  };
  const opened = async (count) => {
    while (gates.length < count) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  write("editor", "second");
  const older = latest.read(names.map(readBot));
  await opened(1);
  const newer = latest.read(names.map(readBot));
  await opened(2);
  gates[1]();
  assert.equal((await newer).editor.text, "second");
  write("editor", "third");
  gates[0]();
  assert.equal((await older).editor.text, "third");
});

async function readWithoutFolder(bot) {
  const real = LatestMessages.prototype.readLast;
  latest.readLast = async (read) => {
    if (read.name === bot) chmodSync(project(bot), 0o000);
    const found = await real.call(latest, read);
    chmodSync(project(bot), 0o755);
    return found;
  };
  shown = await latest.read(names.map(readBot));
}

test("a folder that can't be read for a moment is read when it can, with no change in the file", async () => {
  write("editor", "new editor");
  await readWithoutFolder("editor");
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});

test("two readings at the same time that find nothing count as one", async () => {
  const real = LatestMessages.prototype.readLast;
  const gates = [];
  latest.readLast = async (bot) => {
    await new Promise((resolve) => gates.push(resolve));
    return real.call(latest, bot);
  };
  const opened = async (count) => {
    while (gates.length < count) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  write("editor", "new editor");
  const first = latest.read(names.map(readBot));
  await opened(1);
  const second = latest.read(names.map(readBot));
  await opened(2);
  chmodSync(project("editor"), 0o000);
  gates[0]();
  await first;
  gates[1]();
  await second;
  chmodSync(project("editor"), 0o755);
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});

test("a bot that changed its model is read again after a reading that fails", async () => {
  await query`insert into bot_switches (bot, previous, agent, created_at) values ('editor', 'claude', 'claude', '2026-12-01T00:00:00.500Z')`;
  write("editor", "new editor");
  await readWithoutFolder("editor");
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});

test("a conversation without messages is read twice, and no more until it changes", async () => {
  writeFileSync(`${project("editor")}/s.jsonl`, "");
  assert.deepEqual(await read(), ["editor"]);
  assert.deepEqual(await read(), ["editor"]);
  assert.deepEqual(await read(), []);
  write("editor", "new editor");
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});

test("a reading that repeats keeps the message of a bot that arrived meanwhile", async () => {
  const real = LatestMessages.prototype.readLast;
  const gates = [];
  latest.readLast = async (bot) => {
    if (!gates.length) await new Promise((resolve) => gates.push(resolve));
    return real.call(latest, bot);
  };
  write("editor", "second");
  const older = latest.read([readBot("editor")]);
  while (!gates.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await latest.read(names.map(readBot));
  gates[0]();
  assert.equal((await older).scout.text, "old scout");
});

test("a conversation that comes back empty is read again, and a bot without files isn't", async () => {
  rmSync(project("scout"), { recursive: true });
  await read();
  write("editor", "new editor");
  const { PATH } = process.env;
  const real = LatestMessages.prototype.readLast;
  latest.readLast = async (bot) => {
    process.env.PATH = `${world.home}/nothing`;
    const found = await real.call(latest, bot).catch(() => real.call(latest, { ...bot, folder: `${bot.folder}-gone` }));
    process.env.PATH = PATH;
    return found;
  };
  await latest.read(names.map(readBot));
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
  assert.deepEqual(await read(), []);
});

test("two readings at the same time never bring an old message back", async () => {
  const real = LatestMessages.prototype.readLast;
  const gates = [];
  latest.readLast = async (bot) => {
    const item = await real.call(latest, bot);
    await new Promise((resolve) => gates.push(resolve));
    return item;
  };
  const opened = async (count) => {
    while (gates.length < count) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  write("editor", "second");
  const older = latest.read(names.map(readBot));
  await opened(1);
  write("editor", "third");
  const newer = latest.read(names.map(readBot));
  await opened(2);
  gates[1]();
  assert.equal((await newer).editor.text, "third");
  gates[0]();
  assert.equal((await older).editor.text, "third");
  assert.deepEqual(await read(), []);
  assert.equal(texts()[0], "third");
});

test("a comparison that ends after another reading keeps the newer message", async () => {
  write("editor", "second");
  const bots = names.map(readBot);
  for (let wait = 0; wait < 60; wait += 6) {
    const text = `after ${wait}`;
    write("editor", text);
    const first = latest.read(bots);
    await new Promise((resolve) => setTimeout(resolve, wait));
    await Promise.all([first, latest.read(bots)]);
    assert.equal((await latest.read(bots)).editor.text, text);
  }
});
