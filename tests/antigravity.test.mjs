import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const { world } = await import("herdr");
const { antigravityEntries, antigravityFiles, antigravityFolder, continueOptions } = await import("../mods/bots/antigravity.js");
const { BotMessages } = await import("../mods/bots/bot-messages.js");
const { query } = await import("../mods/bots/database.js");
const { antigravityModels } = await import("../mods/bots/models.js");
const { linesOf: olderLinesOf } = await import("../mods/bots/older-lines.js");
const { readOpenTools } = await import("../mods/bots/open-tools.js");
const { findSaved, placeOf, readNear } = await import("../mods/bots/saved.js");
const { parsers, readTranscript } = await import("../mods/bots/transcript.js");
const { messageArrived, readTurn } = await import("../mods/bots/turns.js");
const { parseAntigravityUsage } = await import("../mods/bots/usage-parse.js");

const [work, stopped] = ["work", "stopped"].map((name) => readFileSync(new URL(`./samples/antigravity-${name}.jsonl`, import.meta.url), "utf8").split("\n").filter(Boolean));
const [first, second, subagent] = ["11111111-aaaa", "22222222-bbbb", "33333333-cccc"];
const folder = (name = "editor") => `${world.home}/botz/${name}`;
const bot = () => ({ name: "editor", agent: "antigravity", folder: folder(), address: "t-editor" });
const pathOf = (id) => `${antigravityFolder()}/brain/${id}/.system_generated/logs/transcript_full.jsonl`;
const shown = (items) => items.map(({ kind, title, text }) => [kind, title ?? text]);
const step = (index, type, more) => JSON.stringify({ step_index: index, source: "MODEL", type, status: "DONE", created_at: `2026-12-25T10:00:${String(index).padStart(2, "0")}Z`, ...more });
const asked = (index, text) => step(index, "USER_INPUT", { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe time\n</ADDITIONAL_METADATA>` });
const said = (index, text, more) => step(index, "PLANNER_RESPONSE", { content: text, ...more });

function keep(id, lines, isListed = folder()) {
  mkdirSync(pathOf(id).replace(/\/[^/]+$/, ""), { recursive: true });
  writeFileSync(pathOf(id), lines.map((line) => `${line}\n`).join(""));
  if (isListed) appendFileSync(`${antigravityFolder()}/history.jsonl`, `${JSON.stringify({ display: 'say "workspace":"x"', timestamp: 1, workspace: isListed, conversationId: id })}\n`);
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(folder(), { recursive: true });
  mkdirSync(antigravityFolder(), { recursive: true });
  world.shared = { "bots.agents": { editor: "antigravity", planner: "claude" } };
  await query`insert into bots (name, agent) values ('editor', 'antigravity')`;
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

test("a conversation of Antigravity 1.6.4 shows the messages, the steps and the answers", () => {
  assert.deepEqual(shown(parsers.antigravity(work)).slice(0, 8), [
    ["event", "Message from t1 planner"], ["event", "Read notes.txt"], ["event", "Wrote new.txt"], ["event", "Edited notes.txt"],
    ["reply", "Updated [notes.txt](file:///home/example/botz/editor/notes.txt) to replace `two` with `TWO`, and created [new.txt](file:///home/example/botz/editor/new.txt) containing `hi`."],
    ["event", "Message from t1 planner"], ["event", "List nonexistent folder"], ["event", "Message from t1 planner"],
  ]);
});

test("each result goes to its own step, and a refused command failed", () => {
  const [, read, wrote, , , , refused] = parsers.antigravity(work);
  assert.match(read.detail, /Showing lines 1-3 of 3\none\ntwo\nthree$/);
  assert.match(wrote.detail, /Created file\.$/);
  assert.deepEqual([read.failed, refused.failed], [false, true]);
  assert.match(refused.detail, /^ls \/nonexistent-folder\n/);
});

test("a compaction is one event, without the command and the text only for the model", () => {
  const items = shown(parsers.antigravity(work));
  assert.equal(items.filter(([, text]) => text === "Summarized the earlier conversation").length, 1);
  assert.ok(!items.some(([, text]) => /Resuming from a compaction|^\/compact$|SYSTEM_MESSAGE/.test(text)));
  assert.deepEqual(items.slice(-2), [["mine", "Say ok."], ["reply", "ok"]]);
});

test("an answer that was stopped stays, with a mark of the interruption", () => {
  const [answer, ending] = parsers.antigravity(stopped).slice(-2);
  assert.match(answer.text, /^1\. Bread/);
  assert.deepEqual([ending.title, ending.interrupted, ending.problem], ["Interrupted before the end", true, true]);
});

test("a step that is written again counts once, and an error is a problem", () => {
  const items = parsers.antigravity([asked(1, "Go"), said(2, "Hal", { status: "RUNNING" }), said(2, "Half and the rest"), step(3, "ERROR_MESSAGE", { error: "The quota was reached" })]);
  assert.deepEqual(shown(items), [["mine", "Go"], ["reply", "Half and the rest"], ["event", "The quota was reached"]]);
  assert.deepEqual([items[1].unfinished, items[2].problem], [undefined, true]);
});

test("a broken line and a type that the app doesn't know are left out", () => {
  assert.deepEqual(antigravityEntries(['{"step_index":1', step(2, "EPHEMERAL_MESSAGE", { content: "x" }), "null"]), []);
});

test("a bot reads only the conversations of its folder, and continues the last one", async () => {
  keep(first, [asked(1, "Old")]);
  keep(second, [asked(2, "New")]);
  keep(subagent, [asked(3, "Work of a subagent")], null);
  keep("44444444-dddd", [asked(4, "Other bot")], folder("planner"));
  assert.deepEqual(shown(await readTranscript(bot(), 50)), [["mine", "Old"], ["mine", "New"]]);
  assert.deepEqual(await continueOptions(folder()), ["--conversation", second]);
  assert.deepEqual(await continueOptions(folder("nobody")), []);
  appendFileSync(`${antigravityFolder()}/history.jsonl`, `${JSON.stringify({ display: "again", timestamp: 2, workspace: folder(), conversationId: first })}\n`);
  assert.deepEqual(await continueOptions(folder()), ["--conversation", first]);
});

test("without Antigravity on the computer nothing is read", async () => {
  rmSync(antigravityFolder(), { recursive: true });
  assert.deepEqual([await antigravityFiles([folder()]), await readTranscript(bot(), 50), await findSaved(folder(), ["x"])], [[], [], []]);
});

test("the turn of a message is found, and a received message arrived", async () => {
  keep(first, [asked(1, "Before"), said(2, "Old answer"), asked(3, '<hc from="t1 planner" message="7">Hi</hc>'), said(4, "", { content: undefined, tool_calls: [{ name: "run_command", args: { CommandLine: "ls" } }] }), step(5, "GENERIC", { content: "notes" }), said(6, "Hello"), asked(7, "Count"), said(8, "Three\nRESULT: done")]);
  const at = (second) => new Date(Date.parse(`2026-12-25T10:00:0${second}.400Z`));
  assert.equal(await messageArrived("antigravity", bot(), { id: 7, sent_at: at(3).toISOString() }), true);
  assert.equal(await messageArrived("antigravity", bot(), { id: 8, sent_at: at(3).toISOString() }), false);
  const turn = await readTurn("antigravity", bot(), at(7), (text) => text === "Count");
  assert.deepEqual([turn.current, turn.problem, shown(turn.items)], [true, null, [["reply", "Three\nRESULT: done"]]]);
});

test("the conversation is read by parts, from the end", async () => {
  keep(first, [asked(1, "One"), said(2, "First"), asked(3, "Two"), said(4, "Second")]);
  const older = olderLinesOf(bot());
  let cursor = await older.first();
  const found = [];
  while (!older.isStart(cursor)) {
    const part = await older.read(cursor, 2);
    found.push(shown(parsers.antigravity(part.content.lines)));
    assert.match(part.oldest, /^2026-12-25T10:00:0\dZ$/);
    cursor = part.next;
  }
  assert.deepEqual(found, [[["mine", "Two"], ["reply", "Second"]], [["mine", "One"], ["reply", "First"]]]);
});

test("the search finds what was written, and opens it in its place", async () => {
  keep(first, [asked(1, "Where is the \"Bread\"?"), said(2, "In the oven"), asked(3, "[room kitchen #1] bread"), said(4, "Bread for the room"), asked(5, '<hc from="t1 planner">bread</hc>'), asked(6, "Thanks")]);
  const [found, ...others] = await findSaved(folder(), ["bread"]);
  assert.deepEqual([found.text, others], ['Where is the "Bread"?', []]);
  const [answer] = await findSaved(folder(), ["oven"]);
  const place = await placeOf(folder(), answer);
  assert.deepEqual([place.path, place.entry], [pathOf(first), answer.source.entry]);
  assert.ok((await readNear(bot(), answer.source)).some((item) => item.id === answer.id));
  assert.equal(await placeOf(folder(), { id: "antigravity-2026-12-25T10:00:09Z-9", time: "" }), null);
});

test("a message of another bot appears between the two", async () => {
  keep(first, [asked(1, '<hc from="t1 planner">Write it</hc>')]);
  writeFileSync(`${folder()}/copy.jsonl`, `${asked(2, '<hc from="t1 planner">From a file of the bot</hc>')}\n`);
  mkdirSync(folder("planner"), { recursive: true });
  writeFileSync(`${folder("planner")}/copy.jsonl`, `${asked(3, '<hc from="t1 editor">From a file of the other</hc>')}\n`);
  const messages = new BotMessages();
  await messages.refresh("2026-12-22T10:00:00.000Z");
  assert.deepEqual(messages.receivedBy("editor").map(({ from, to, text }) => [from, to, text]), [["planner", "editor", "Write it"]]);
  assert.deepEqual(messages.receivedBy("planner"), []);
});

test("the tokens of each answer are counted once", () => {
  const usage = parseAntigravityUsage([...work, work[1]], first);
  assert.equal(usage.length, work.filter((line) => line.includes('"input_tokens":')).length);
  assert.deepEqual(usage[0], { id: `${first} 1`, model: "gemini-4-hydrogen-low", time: "2026-12-25T09:10:51.000Z", input: 12699, written: null, cached: 0, output: 255 });
  assert.equal(usage.find(({ id }) => id === `${first} 21`).model, "Summary of the conversation");
});

test("the models are grouped by their level", () => {
  const models = antigravityModels("Fetching available models...\ngemini-4-hydrogen-high\tGemini Hydrogen (High)\ngemini-4-hydrogen-low\tGemini Hydrogen (Low)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n");
  assert.deepEqual(models.slice(1), [
    { id: "gemini-4-hydrogen", label: "Gemini Hydrogen", levels: [{ id: "gemini-4-hydrogen-high", label: "High", name: "Gemini Hydrogen High" }, { id: "gemini-4-hydrogen-low", label: "Low", name: "Gemini Hydrogen Low" }] },
    { id: "gemini-pro", label: "Orchestrator", levels: [{ id: "gemini-pro-orchestrator", label: "Carbon", name: "Orchestrator Carbon" }] },
  ]);
});

test("the app never offers buttons for a request that it can't prove", async () => {
  assert.deepEqual(await readOpenTools(bot()), []);
});
