import "./support/register.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import test, { after, beforeEach } from "node:test";

const { world } = await import("herdr");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { cardFor, conversationFor, stateFor } = await import(base + "phone-views.js");
const { createRoom } = await import(base + "rooms.js");
const { findSaved } = await import(base + "saved.js");
const { searchMessages } = await import(base + "search.js");
const { createTask, readTask, readTasks } = await import(base + "tasks.js");

const written = ["mango has the plan", "ask @dante for it"];
const folder = () => `${world.home}/botz/bia`;
const lookalikes = (count) => Array.from({ length: count }, (_item, index) => `@dante-two step ${index}`);
const time = (index) => new Date(Date.parse("2026-12-20T10:00:00Z") + index * 1000).toISOString();

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["bia", "dante", "dante-two"]) mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
  const names = { dante: "claude", "dante-two": "claude", bia: "claude" };
  Object.assign(world, { shared: { "bots.agents": names, "bots.names": { dante: "mango" }, "bots.oldNames": { dante: ["lis"] } }, bots: { bia: "idle", dante: "idle" }, hc: [], props: { botsRoot: "~/botz" } });
  await createRoom("one", ["bia", "dante"]);
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("in a room, messages about a bot with a longer name don't hide the ones of the bot", async () => {
  for (const text of [...written, ...lookalikes(25)]) await query`insert into room_messages (room, sender, text, depth) values ('one', '', ${text}, 0)`;
  const [group] = await searchMessages(["mango"], []);
  assert.deepEqual(group?.hits.map(({ excerpt }) => excerpt.text).sort(), [...written].sort());
});

test("on the board, cards about a bot with a longer name don't hide the ones of the bot", async () => {
  for (const title of written) await createTask({ title, details: "", bot: "bia" });
  const rows = JSON.stringify(lookalikes(105));
  await query`insert into tasks (title, details, bot, state, created_at) select value, '', 'bia', 'todo', '2099-01-01T00:00:00.000Z' from json_each(${rows})`;
  assert.deepEqual((await searchMessages(["mango"], [])).map(({ name }) => name.replace(/^.* · /, "")).sort(), [...written].sort());
});

test("in a conversation, messages about a bot with a longer name don't hide the ones of the bot", async () => {
  const project = `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
  mkdirSync(project, { recursive: true });
  const lines = [...written, ...lookalikes(45)].map((text, index) => JSON.stringify({ type: "assistant", uuid: `u${index}`, cwd: folder(), timestamp: time(index), message: { content: [{ type: "text", text }] } }));
  writeFileSync(`${project}/s.jsonl`, `${lines.join("\n")}\n`);
  assert.deepEqual((await findSaved(folder(), ["mango"])).map(({ text }) => text).sort(), [...written].sort());
});

test("in a conversation of Devin, messages about a bot with a longer name don't hide the ones of the bot", async () => {
  const saved = `${world.home}/.local/share/devin/cli`;
  mkdirSync(saved, { recursive: true });
  const texts = [...written, ...lookalikes(45)];
  const rows = texts.map((content, index) => `insert into message_nodes values ('one-1', ${index + 1}, ${index || "null"}, '${JSON.stringify({ role: "assistant", content, metadata: {} })}', ${1766484000 + index}, '{}');`);
  execFileSync("sqlite3", [`${saved}/sessions.db`], { input: `
    create table sessions (id text, working_directory text, hidden integer, last_activity_at integer, main_chain_id integer);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text);
    create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
    insert into sessions values ('one-1', '${folder()}', 0, 1, ${texts.length});
    ${rows.join("\n")}` });
  assert.deepEqual((await findSaved(folder(), ["mango"])).map(({ text }) => text).sort(), [...written].sort());
});

test("on the phone, the lists and the quotes show the name of today, and Done when has labels", async () => {
  const bot = { name: "bia", status: "idle", last: { text: "ask **@lis**", time: time(1), received: true } };
  assert.equal(stateFor({ bots: [bot], rooms: [], waiting: [] }).bots[0].last.text, "ask @mango");
  const quoted = { kind: "mine", id: 1, time: time(1), text: "ok", quote: { author: "bia", text: "ask @dante" } };
  assert.equal(conversationFor([quoted], []).items[0].quote.text, "ask @mango");
  await createTask({ title: "Plan", details: "", bot: "bia", done_when: "@lis agrees" });
  const [task] = await readTasks();
  assert.equal(cardFor(task, await readTask(task.id)).done_when, "\ue000dante\ue001@mango\ue002 agrees");
});
