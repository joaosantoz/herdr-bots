import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { LatestMessages } = await import("../mods/bots/latest-messages.js");
const { readBot } = await import("../mods/bots/team.js");
const { query } = await import("../mods/bots/database.js");

const project = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
let latest;
let records;

const stamp = () => new Date(Date.UTC(2026, 11, 1) + (records += 1) * 1000).toISOString();
const entry = (type, content, more = {}) => `${JSON.stringify({ type, uuid: `record-${records}`, timestamp: stamp(), cwd: `${world.home}/botz/editor`, ...more, message: { id: `m${records}`, content, stop_reason: type === "assistant" ? "end_turn" : undefined } })}\n`;
const reply = (text) => entry("assistant", [{ type: "text", text }]);
const asked = (text) => entry("user", text);
const tools = (count, size = 10) => Array.from({ length: count }, () => {
  const id = `tool-${records}`;
  return entry("assistant", [{ type: "tool_use", id, name: "Bash", input: { command: "ls" } }]) + entry("user", [{ type: "tool_result", tool_use_id: id, content: "x".repeat(size) }]);
}).join("");
const write = (text, bot = "editor") => appendFileSync(`${project(bot)}/s.jsonl`, text);
const settled = () => Promise.all([...latest.older.values()].map((reading) => reading.done));
const shown = async (names = ["editor"]) => {
  await latest.read(names.map(readBot));
  await settled();
  return latest.shown.editor?.text;
};

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  mkdirSync(project("editor"), { recursive: true });
  Object.assign(world, { shared: { "bots.agents": { editor: "claude" } }, bots: { editor: "idle" }, hc: [], programs: null, props: { botsRoot: "~/botz" } });
  latest = new LatestMessages();
  records = 0;
});
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const count of [30, 500]) {
  test(`a bot that ended with ${count} tool calls shows its last message when the app opens`, async () => {
    write(asked("do it") + reply("on it") + tools(count));
    assert.equal(await shown(), "on it");
  });
}

test("a bot with no message shows none, and is not read back again while the app is open", async () => {
  write(tools(100));
  assert.equal(await shown(), undefined);
  world.programs = [];
  write(tools(1));
  assert.equal(await shown(), undefined);
  assert.equal(world.programs.filter((args) => args.includes("500")).length, 0);
});

test("a message from before the bot was born doesn't count", async () => {
  write(asked("old") + reply("old answer") + tools(100));
  writeFileSync(`${world.home}/botz/editor/.herdr-bot.json`, JSON.stringify({ created_at: "2026-12-10T00:00:00.000Z" }));
  assert.equal(await shown(), undefined);
});

test("a message further than the limit is not found", async () => {
  write(asked("far away") + tools(2100));
  assert.equal(await shown(), undefined);
});

test("a bot with a message in the last lines runs the same programs as before", async () => {
  write(asked("near") + reply("near answer"));
  world.programs = [];
  assert.equal(await shown(), "near answer");
  assert.equal(world.programs.filter((args) => args.includes("500")).length, 0);
});

test("a room answer and a card turn are not messages: the last real one is shown", async () => {
  write(asked("a real question") + reply("a real answer") + tools(100) + asked("[task #1] Write the notes") + tools(10) + reply("the card is done") + asked("[room team #2] hello") + tools(10) + reply("hello room"));
  assert.equal(await shown(), "a real answer");
});

test("a reading that fails shows nothing, without an error, and is tried again at the next change", async () => {
  write(asked("do it") + tools(100));
  let fails = 1;
  world.programs = { push: (args) => { if (args.includes("500") && fails-- > 0) throw new Error("forced"); } };
  assert.equal(await shown(), undefined);
  assert.equal("editor" in latest.shown, false);
  write(tools(1));
  assert.equal(await shown(), "do it");
});

test("the list doesn't wait for the earlier reading, and shows it when it ends", async () => {
  write(asked("do it") + tools(100));
  const first = await latest.read([readBot("editor")]);
  assert.equal("editor" in first, false);
  await settled();
  assert.equal(first.editor.text, "do it");
  assert.equal(world.shared["bots.lateMessages"], 1);
});

test("an earlier reading that ends late doesn't replace a newer message", async () => {
  write(asked("do it") + tools(100));
  await latest.read([readBot("editor")]);
  write(reply("newer"));
  await latest.read([readBot("editor")]);
  await settled();
  assert.equal(latest.shown.editor.text, "newer");
});

test("a bot made again with the same name doesn't take the earlier reading", async () => {
  write(asked("do it") + tools(100));
  assert.equal(await shown(), "do it");
  writeFileSync(`${world.home}/botz/editor/.herdr-bot.json`, JSON.stringify({ created_at: "2026-12-20T00:00:00.000Z" }));
  latest.shown = {};
  latest.marks = new Map();
  assert.equal(await shown(), undefined);
});

test("a bot that only works on cards shows the last real message, or none", async () => {
  const card = () => asked("[task #1] Write the notes") + tools(40) + reply("the card is done");
  await query`insert into tasks (id, title, details, bot, state) values (1, 'Write the notes', '', 'editor', 'done')`;
  await query`insert into task_runs (task, bot, state, comment, sent_at, ended_at) values (1, 'editor', 'answered', '', '2026-12-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')`;
  write(card() + card() + card());
  assert.equal(await shown(), undefined);
  latest = new LatestMessages();
  writeFileSync(`${project("editor")}/s.jsonl`, `${asked("a real question")}${reply("a real answer")}${card()}${card()}${card()}`);
  await query`update task_runs set sent_at = ${new Date(Date.UTC(2026, 11, 1) + (records - 240) * 1000).toISOString()}`;
  assert.equal(await shown(), "a real answer");
});

test("a reading that was replaced by another, of a new agent, shows nothing when it ends", async () => {
  write(asked("do it") + tools(100));
  await latest.read([readBot("editor")]);
  const stale = latest.older.get("editor");
  latest.older.set("editor", { isDone: false, item: undefined });
  await stale.done;
  assert.equal("editor" in latest.shown, false);
});
