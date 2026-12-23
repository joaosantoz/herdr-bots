import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { LatestMessages } = await import("../mods/bots/latest-messages.js");
const { readBot } = await import("../mods/bots/team.js");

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
  latest.readLast = async (bot, before) => {
    reads.push(bot.name);
    return LatestMessages.prototype.readLast.call(latest, bot, before);
  };
  shown = await latest.read(names.map(readBot), shown);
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
  const reads = await read().catch(() => null);
  world.diskOf = diskOf;
  assert.deepEqual(reads, names);
  assert.deepEqual(await read(), names);
});

test("a reading that fails is tried again", async () => {
  write("editor", "new editor");
  latest.readLast = async () => {
    throw new Error("no");
  };
  await assert.rejects(latest.read(names.map(readBot), shown));
  assert.deepEqual(await read(), ["editor"]);
  assert.equal(texts()[0], "new editor");
});
