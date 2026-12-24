import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const { world } = await import("herdr");
const { linesOf: olderLinesOf } = await import("../mods/bots/older-lines.js");
const { query } = await import("../mods/bots/database.js");
const { droidProject, readDroidLines } = await import("../mods/bots/droid.js");
const { readOpenTools } = await import("../mods/bots/open-tools.js");
const { parseBoxedQuestion } = await import("../mods/bots/question.js");
const { parsers } = await import("../mods/bots/transcript.js");
const { parseDroidUsage } = await import("../mods/bots/usage-parse.js");
const { prove } = await import("../mods/bots/whole-request.js");

const folder = () => `${world.home}/botz/editor`;
const bot = () => ({ name: "editor", agent: "droid", folder: folder(), address: "t-editor" });
const linesOf = (name) => readFileSync(new URL(`./samples/droid-${name}.jsonl`, import.meta.url), "utf8").split("\n").filter(Boolean);
const upToTheRequest = () => linesOf("command").slice(0, 5);
const shown = (lines) => parsers.droid(lines).map(({ kind, title, text }) => [kind, title ?? text]);

function keep(lines) {
  mkdirSync(droidProject(folder()), { recursive: true });
  writeFileSync(`${droidProject(folder())}/one.jsonl`, lines.map((line) => `${line}\n`).join(""));
}

beforeEach(() => {
  world.sleep = async () => ({ code: 0, stdout: "", stderr: "" });
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

test("a conversation of Droid 1.41.0 shows the message and the answer, without the text only for the model", async () => {
  keep(linesOf("answer"));
  assert.deepEqual(shown(await readDroidLines(folder(), 50)), [["event", "Made-up notice"], ["mine", "say hello"], ["reply", "Hello"]]);
});

test("a command of Droid 1.41.0 shows its summary, and the answer ends the turn", () => {
  const items = parsers.droid(linesOf("command"));
  assert.deepEqual(items.map(({ kind, title, text }) => [kind, title ?? text]), [["event", "Made-up notice"], ["mine", "run it"], ["event", "Create a test file"], ["reply", "Hello"]]);
  assert.equal(items[2].failed, false);
  assert.ok(!items.at(-1).unfinished);
});

test("a command that Droid 1.41.0 refused ends as a problem", () => {
  const items = parsers.droid(linesOf("refused"));
  const [command, , ending] = items.slice(-3);
  assert.deepEqual([command.title, command.failed], ["Create a test file", true]);
  assert.deepEqual([ending.title, ending.problem], ["Droid stopped: permission rejected", true]);
});

const endings = (items) => items.filter(({ problem }) => problem).map(({ title }) => title);
const changed = (lines, type, change) => lines.map((line) => (JSON.parse(line).type === type ? JSON.stringify({ ...JSON.parse(line), ...change }) : line));

for (const [reason, title] of [["permission_rejected", "Droid stopped: permission rejected"], ["model_usage_exhausted", "Droid stopped: model usage exhausted"]]) {
  test(`the chat shows once that a turn of Droid ended with ${reason}, as the card does`, async () => {
    const lines = changed(linesOf("refused"), "agent_turn_outcome", { reason });
    keep(lines);
    const inChat = parsers.droid(await readDroidLines(folder(), 50));
    assert.deepEqual(endings(inChat), [title]);
    assert.deepEqual(inChat, parsers.droid(lines));
  });
}

test("an error that Droid also writes as a notice appears once in the chat", async () => {
  const lines = linesOf("refused");
  const place = lines.findIndex((line) => JSON.parse(line).type === "agent_turn_outcome");
  const notice = JSON.stringify({ type: "message", id: "notice", timestamp: "2026-12-24T10:00:00.000Z", message: { role: "user", systemNotice: true, content: [{ type: "text", text: "The limit was reached" }] } });
  keep(lines.toSpliced(place, 0, notice));
  assert.deepEqual(endings(parsers.droid(await readDroidLines(folder(), 50))), ["The limit was reached"]);
});

test("an ending without an error shows nothing new in the chat", async () => {
  for (const name of ["answer", "command"]) {
    keep(linesOf(name));
    assert.deepEqual(endings(parsers.droid(await readDroidLines(folder(), 50))), []);
  }
});

test("the ending of an old turn stays with its last message, wherever the page is cut", async () => {
  const turns = [1, 2, 3].flatMap((turn) => linesOf("refused").slice(2).map((line) => line.replaceAll('"id-', `"turn${turn}-`)));
  mkdirSync(folder(), { recursive: true });
  await query`insert into bots (name, agent) values ('editor', 'droid')`;
  keep(turns);
  const older = olderLinesOf(bot());
  for (const size of [1, 2, 3, 5]) {
    let cursor = await older.first();
    const found = [];
    while (!older.isStart(cursor)) {
      const part = await older.read(cursor, size);
      found.push(...endings(parsers.droid(part.content.lines)));
      cursor = part.next;
    }
    assert.equal(found.length, 3, `pages of ${size}`);
  }
});

test("Droid 1.41.0 writes no ending when its program is stopped in a turn", () => {
  assert.deepEqual(shown(linesOf("stopped")).at(-1), ["mine", "work slowly"]);
});

test("the open request of Droid 1.41.0 is found until its result is written", async () => {
  keep(upToTheRequest());
  assert.deepEqual((await readOpenTools(bot())).map(({ name, input }) => [name, input.command]), [["Execute", "touch made-by-test.txt"]]);
  keep(linesOf("command"));
  assert.deepEqual(await readOpenTools(bot()), []);
});

test("a command with the fields of Droid 1.41.0 can't be answered from the card, because the app doesn't know them", async () => {
  const box = ["╭────────╮", "│\x1b[1m Yes, allow │", "│ No, cancel │", "╰────────╯", " ↑↓ navigate   Enter select"];
  const question = parseBoxedQuestion(`\x1b[2J${["Earlier words", "", "", "EXECUTE", "touch made-by-test.txt", "", "Allow this command?", ...box].join("\r\n")}`);
  const request = upToTheRequest();
  keep(request);
  assert.equal((await prove(bot(), question)).proof, "partial");
  const entry = JSON.parse(request.at(-1));
  const [tool] = entry.message.content;
  const onlyCommand = { ...entry, message: { ...entry.message, content: [{ ...tool, input: { command: tool.input.command } }] } };
  keep([...request.slice(0, -1), JSON.stringify(onlyCommand)]);
  assert.equal((await prove(bot(), question)).proof, "whole");
});

test("the tokens of Droid 1.41.0 are read from the end of the turn", () => {
  const { responses } = parseDroidUsage(linesOf("command"));
  assert.equal(responses.length, 1);
  assert.deepEqual([responses[0].input, responses[0].output], [20, 10]);
});
