import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { since } = await import(base + "birth.js");
const { createBot } = await import(base + "create.js");
const { query } = await import(base + "database.js");
const { BotsList } = await import(base + "list.js");
const { findSaved, placeOf, readNear } = await import(base + "saved.js");
const { sameBots } = await import(base + "returning-bots.js");
const { readBot, startBot } = await import(base + "team.js");
const { readSource, readTemplate, saveTemplate } = await import(base + "templates.js");
const { hasConversation, readTranscript } = await import(base + "transcript.js");

const agents = ["claude", "devin", "droid", "antigravity"];
const flags = { claude: "--continue", devin: "--continue", droid: "--resume --last", antigravity: "--conversation 0" };
const always = { antigravity: " --mode accept-edits" };
const opens = (agent, more = "") => `${agent}${always[agent] ?? ""}${more}`;
const folder = (name = "eva") => `${world.home}/botz/${name}`;
const birthPath = (name) => `${folder(name)}/.herdr-bot.json`;
const old = "2026-01-02T01:00:00.000Z";
const later = () => new Date(Date.now() + 1000).toISOString();

function append(project, session, entries) {
  mkdirSync(project, { recursive: true });
  appendFileSync(`${project}/${session}.jsonl`, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
}

const devinPath = () => `${world.home}/.local/share/devin/cli/sessions.db`;
const devin = (sql) => execFileSync("sqlite3", [devinPath()], { input: sql });

const sessions = { old: "0", new: "1" };
const talk = {
  antigravity(word, time) {
    const root = `${world.home}/.gemini/antigravity-cli`;
    const id = sessions[word] ?? "2";
    append(`${root}/brain/${id}/.system_generated/logs`, "transcript_full", [["USER_INPUT", `<USER_REQUEST>\n${word} question\n</USER_REQUEST>`], ["PLANNER_RESPONSE", `${word} answer`]].map(([type, content], index) => ({ step_index: index, type, status: "DONE", created_at: time.replace(/\.\d+Z/, "Z"), content })));
    append(root, "history", [{ display: word, timestamp: 1, workspace: folder(), conversationId: id }]);
  },
  claude: (word, time) => append(`${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`, word, ["user", "assistant"].map((type) => ({
    type, uuid: `${word}-${type}`, sessionId: word, cwd: folder(), timestamp: time, message: { role: type, content: type === "user" ? `${word} question` : [{ type: "text", text: `${word} answer` }], stop_reason: "end_turn" },
  }))),
  droid: (word, time) => append(`${world.home}/.factory/sessions/${folder().replaceAll("/", "-")}`, word, [{ type: "session_start", id: word, cwd: folder() }, ...["user", "assistant"].map((role) => ({
    type: "message", id: `${word}-${role}`, timestamp: time, message: { role, content: [{ type: "text", text: `${word} ${role === "user" ? "question" : "answer"}` }] },
  }))]),
  devin(word, time) {
    const seconds = Math.ceil(Date.parse(time) / 1000);
    mkdirSync(`${world.home}/.local/share/devin/cli`, { recursive: true });
    devin(`create table if not exists sessions (id text, working_directory text, hidden integer, last_activity_at integer, main_chain_id integer);
      create table if not exists message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text);
      create table if not exists tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
      insert into sessions values ('${word}', '${folder()}', 0, ${seconds}, 2);
      insert into message_nodes values ('${word}', 1, null, '{"role":"user","content":"${word} question","metadata":{"is_user_input":true}}', ${seconds}, '{}'), ('${word}', 2, 1, '{"role":"assistant","content":"${word} answer"}', ${seconds}, '{}');`);
  },
};

const starts = () => world.hc.filter(([name]) => name === "run").map((args) => args.slice(args.lastIndexOf("--") + 1).join(" "));
const shown = async () => (await readTranscript(readBot("eva"), 60)).map((item) => item.text);
const found = async (word) => (await findSaved(folder(), [word])).map((item) => item.text).sort();
const both = (word) => [`${word} question`, `${word} answer`];

async function start() {
  world.bots = {};
  world.hc.length = 0;
  await startBot(readBot("eva"));
  return starts();
}

async function createAgain(agent) {
  rmSync(folder(), { recursive: true });
  world.hc.length = 0;
  world.bots = {};
  assert.equal(await createBot("eva", { agent }), null);
}

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(folder(), { recursive: true });
  Object.assign(world, {
    shared: {}, bots: {}, hc: [], notified: [], beforeExec: null, props: { botsRoot: "~/botz" },
    knownAgents: agents.map((key) => ({ key, installed: true, run: [key] })),
    answerHc(args) {
      if (args[0] !== "run") return null;
      const name = args[args.indexOf("--name") + 1];
      world.bots[name] = "idle";
      return { stdout: JSON.stringify({ address: `t-${name}` }) };
    },
    writeTextFile: (path, text) => writeFileSync(path, text),
  });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const agent of agents) {
  test(`${agent}: a new bot starts its own conversation and goes on in it, and the old files stay`, async () => {
    talk[agent]("old", old);
    await createAgain(agent);
    assert.deepEqual([starts(), await shown(), await found("old")], [[opens(agent)], [], []]);
    assert.deepEqual(await start(), [opens(agent)]);
    talk[agent]("new", later());
    assert.deepEqual([await start(), await shown(), await found("question")], [[opens(agent, ` ${flags[agent].replace("0", "1")}`)], both("new"), ["new question"]]);
    rmSync(birthPath());
    assert.deepEqual([await shown(), await found("old")], [[...both("old"), ...both("new")], both("old").sort()]);
  });

  test(`${agent}: a bot from before continues and shows everything`, async () => {
    await createAgain(agent);
    rmSync(birthPath());
    talk[agent]("old", old);
    assert.deepEqual([await start(), await shown(), (await found("old")).length], [[opens(agent, ` ${flags[agent]}`)], both("old"), 2]);
  });
}

test("the old folder brought back, moved or copied, has its conversation", async () => {
  await createAgain("claude");
  writeFileSync(birthPath(), JSON.stringify({ id: "a", created_at: "2026-01-01T00:00:00.000Z" }));
  talk.claude("old", old);
  cpSync(folder(), `${world.home}/backup`, { recursive: true });
  renameSync(folder(), `${world.home}/away`);
  mkdirSync(folder());
  await createAgain("claude");
  assert.deepEqual(await shown(), []);
  for (const place of ["away", "backup"]) {
    rmSync(folder(), { recursive: true });
    renameSync(`${world.home}/${place}`, folder());
    assert.deepEqual([await start(), await shown()], [place === "away" ? [] : ["claude --continue"], both("old")]);
    await sameBots(["eva"]);
    assert.deepEqual([await start(), await shown()], [["claude --continue"], both("old")]);
  }
});

for (const [name, text] of Object.entries({
  empty: "", cut: "{\"id\":\"a\",\"crea", list: "[]", nothing: "null", number: "{\"created_at\":5e99}", words: "{\"created_at\":\"soon\"}", future: JSON.stringify({ created_at: "2999-01-01T00:00:00.000Z" }),
})) {
  test(`a file that is wrong (${name}) hides nothing`, async () => {
    talk.claude("old", old);
    await createAgain("claude");
    writeFileSync(birthPath(), text);
    assert.deepEqual([await start(), await shown(), (await found("old")).length], [["claude --continue"], both("old"), 2]);
  });
}

test("the messages near a result and the changes of agent of the old bot don't show either", async () => {
  talk.claude("old", old);
  await query`insert into bot_switches (bot, previous, agent, created_at) values ('eva', 'devin', 'claude', '2026-01-02T00:00:00.000Z')`;
  await createAgain("claude");
  talk.claude("new", later());
  assert.deepEqual(await shown(), both("new"));
  const near = async (word) => (await readNear(readBot("eva"), await placeOf(folder(), { id: `${word}-user`, time: old }))).map((item) => item.text);
  assert.deepEqual([await near("old"), await near("new")], [[], both("new")]);
});

test("search still finds an item without a time, but it isn't a reason to continue", async () => {
  await createAgain("claude");
  talk.claude("timeless", undefined);
  assert.equal(await hasConversation("claude", readBot("eva")), false);
  assert.equal((await found("timeless")).length, 2);
});

test("a terminal with the name that is still open stops the creation, and nothing changes", async () => {
  rmSync(folder(), { recursive: true });
  world.bots.eva = "idle";
  assert.equal(await createBot("eva", { agent: "claude" }), "A terminal named eva is still open. Close it, then create the bot.");
  assert.deepEqual([existsSync(folder()), starts()], [false, []]);
  mkdirSync(folder());
  assert.match(await createBot("eva", { agent: "claude" }), /already a bot/);
});

test("if the file can't be written, no folder is left and nothing of the old bot is cleared", async () => {
  await query`insert into bot_profiles (bot, role) values ('eva', 'Old role')`;
  rmSync(folder(), { recursive: true });
  world.writeTextFile = (path, text) => {
    if (path.endsWith(".herdr-bot.json")) throw new Error("disk is full");
    writeFileSync(path, text);
  };
  assert.match(await createBot("eva", { agent: "claude" }), /disk is full/);
  assert.deepEqual([existsSync(folder()), starts(), (await query`select role from bot_profiles where bot = 'eva'`)[0].role], [false, [], "Old role"]);
});

test("a template and a copy never take the file, so a copy is a new bot", async () => {
  await createAgain("claude");
  await saveTemplate("mine", await readSource("eva"));
  assert.deepEqual(readdirSync(`${world.home}/botz/.templates/mine`).sort(), ["AGENTS.md", "template.json"]);
  await createBot("copy", await readTemplate("mine"));
  await createBot("twin", await readSource("eva"));
  const ids = ["eva", "copy", "twin"].map((name) => JSON.parse(readFileSync(birthPath(name), "utf8")).id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every((id) => /^[0-9a-f]{32}$/.test(id)));
});

test("a conversation that a card opened after the birth still counts from its own start", async () => {
  await createAgain("claude");
  talk.claude("new", later());
  assert.equal(await hasConversation("claude", readBot("eva")), true);
  await query`insert into bot_conversations (bot, agent, run, state, created_at) values ('eva', 'claude', 1, 'open', '2999-01-01T00:00:00.000Z')`;
  assert.equal(await hasConversation("claude", readBot("eva")), false);
});

test("the list doesn't keep the last message of the old bot, even if it never saw the folder missing", async () => {
  const cx = { notify() {}, spawn() {}, timer: { every() {} } };
  const list = new BotsList();
  list.init(cx);
  talk.claude("old", old);
  await list.load(cx);
  assert.equal(list.last.eva.text, "old answer");
  await createAgain("claude");
  await list.load(cx);
  assert.equal(list.last.eva, undefined);
  talk.claude("new", later());
  await list.load(cx);
  assert.equal(list.last.eva.text, "new answer");
  rmSync(`${world.home}/.claude`, { recursive: true });
  await list.load(cx);
  assert.equal(list.last.eva.text, "new answer");
});

test("times are compared as times, and one that can't be read hides nothing", () => {
  const isShown = since("2026-12-23T10:00:00.000Z");
  const times = ["2026-12-23T07:00:06-03:00", "2026-12-23T06:59:06-03:00", Date.parse("2026-12-23T10:00:01Z"), Date.parse("2026-12-23T09:59:59Z"), "soon", "", null, undefined];
  assert.deepEqual(times.map((time) => isShown({ time })), [true, false, true, false, true, true, true, true]);
  assert.equal(since("")({ time: "1999-01-01T00:00:00Z" }), true);
});
