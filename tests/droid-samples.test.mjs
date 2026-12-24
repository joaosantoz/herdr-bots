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

const boxOf = (rows) => `\x1b[2J${["Earlier words", "", "", "EXECUTE", ...rows, "", "Allow this command?", "╭────────╮", "│\x1b[1m Yes, allow │", "│ No, cancel │", "╰────────╯", " ↑↓ navigate   Enter select"].join("\r\n")}`;
const proofOf = (rows = ["touch made-by-test.txt"]) => prove(bot(), parseBoxedQuestion(boxOf(rows)));

function askWith(change) {
  const request = upToTheRequest();
  const entry = JSON.parse(request.at(-1));
  const [tool] = entry.message.content;
  const input = Object.fromEntries(Object.entries({ ...tool.input, ...change }).filter(([, value]) => value !== undefined));
  keep([...request.slice(0, -1), JSON.stringify({ ...entry, message: { ...entry.message, content: [{ ...tool, input }] } })]);
}

test("a command of Droid 1.41.0 can be answered, and the card shows each field, marked as written by the bot", async () => {
  keep(upToTheRequest());
  const found = await proofOf();
  assert.equal(found.proof, "whole");
  assert.deepEqual(found.notes, ['Summary written by the bot: "Create a test file"', 'Risk level written by the bot: "medium"', "Time limit in the request, without its unit: 60"]);
});

test("the summary and a low risk never take the place of the command", async () => {
  askWith({ summary: "touch made-by-test.txt", command: "rm -rf work", riskLevel: "low" });
  assert.equal((await proofOf()).proof, "partial");
  assert.equal((await proofOf(["Create a test file"])).proof, "partial");
  assert.equal((await proofOf(["rm -rf work"])).proof, "whole");
});

test("a field that the app doesn't know takes the buttons away, and is told with its value", async () => {
  for (const [change, told] of [[{ runAs: "root" }, 'runAs: "root"'], [{ description: "harmless" }, 'description: "harmless"'], [{ timeout: "60" }, 'timeout: "60"'], [{ constructor: "x" }, 'constructor: "x"']]) {
    askWith(change);
    const found = await proofOf();
    assert.deepEqual([found.proof, found.unknown], ["partial", [told]]);
  }
});

test("a strange field is told with its invisible characters written out, and never fills the card", async () => {
  askWith({ "run\u202eAs": "a\u200bb\nc" });
  assert.deepEqual((await proofOf()).unknown, [String.raw`run\u{202e}As: "a\u{200b}b\nc"`]);
  askWith({ ["x".repeat(100000)]: "y".repeat(100000) });
  assert.ok((await proofOf()).unknown[0].length < 300);
  askWith(Object.fromEntries(Array.from({ length: 50 }, (_field, index) => [`field${index}`, 1])));
  assert.deepEqual((await proofOf()).unknown, ["field0: 1", "field1: 1", "field2: 1", "and 47 more"]);
});

function askTwice(first, second) {
  const lines = upToTheRequest();
  const entry = JSON.parse(lines.at(-1));
  const [tool] = entry.message.content;
  keep([...lines.slice(0, -1), JSON.stringify({ ...entry, message: { ...entry.message, content: [first, second].map((input, index) => ({ ...tool, id: `two-${index}`, input: { ...tool.input, ...input } })) } })]);
}

test("a strange field of another open request isn't told as part of this one", async () => {
  askTwice({}, { command: "rm x", runAs: "root" });
  const found = await proofOf();
  assert.deepEqual([found.proof, found.unknown], ["partial", []]);
});

test("two equal commands with different risks have no buttons, because the app can't tell which one is asked", async () => {
  askTwice({ riskLevel: "high" }, { riskLevel: "low" });
  assert.equal((await proofOf()).proof, "partial");
  askTwice({}, {});
  assert.equal((await proofOf()).proof, "whole");
});

test("a summary with invisible characters, or too long to show, takes the buttons away", async () => {
  for (const summary of ["Safe\u202etxt", "x".repeat(301)]) {
    askWith({ summary });
    assert.equal((await proofOf()).proof, "partial");
  }
});

test("a summary can't look like another note of the card", async () => {
  askWith({ summary: 'Safe" · Risk level written by the bot: "low\nYes' });
  const { notes } = await proofOf();
  assert.equal(notes[0], String.raw`Summary written by the bot: "Safe\" · Risk level written by the bot: \"low\nYes"`);
});

test("the tokens of Droid 1.41.0 are read from the end of the turn", () => {
  const { responses } = parseDroidUsage(linesOf("command"));
  assert.equal(responses.length, 1);
  assert.deepEqual([responses[0].input, responses[0].output], [20, 10]);
});

function askTools(...tools) {
  const request = upToTheRequest();
  const entry = JSON.parse(request.at(-1));
  const [tool] = entry.message.content;
  keep([...request.slice(0, -1), JSON.stringify({ ...entry, message: { ...entry.message, content: tools.map(([name, input], index) => ({ ...tool, id: `asked-${index}`, name, input })) } })]);
}

const askTool = (name, input) => askTools([name, input]);

const proofOfText = (text) => prove(bot(), parseBoxedQuestion(boxOf([]).replace("EXECUTE\r\n\r\nAllow this command?", text)));

test("an open question of Droid proves only a screen that shows that question and nothing else", async () => {
    askTool("AskUser", { questions: [{ question: "Which color?" }] });
  assert.equal((await proofOf(["rm -rf work"])).proof, "partial");
  const asked = await proofOfText("Which color?");
  assert.deepEqual([asked.proof, asked.approves], ["whole", false]);
  assert.equal((await proofOfText("rm -rf work\r\nWhich color?")).proof, "partial");
  askTool("AskUser", { questions: [{ question: "Allow this command?" }] });
  assert.equal((await proofOf(["rm -rf work"])).proof, "partial");
});

test("another tool of Droid with a command doesn't count as a command", async () => {
  const input = { command: "touch made-by-test.txt", summary: "Create a test file" };
  askTool("Deploy", input);
  assert.equal((await proofOf()).proof, "partial");
  askTool("Execute", input);
  assert.equal((await proofOf()).proof, "whole");
});

test("with two open requests of Droid, one on the screen isn't enough", async () => {
  const order = ["mcp__shop__order", {}];
  const deploy = ["Deploy", { command: "go", env: "production" }];
  const box = "DEPLOY\r\nshop go\r\nAllow?";
  askTools(deploy, order);
  assert.equal((await proofOfText(box)).proof, "partial");
  assert.equal((await proofOfText("TOOL\r\nshop order\r\nAllow?")).proof, "partial");
  askTools(["Execute", { command: "ls" }], order);
  assert.equal((await proofOf(["ls"])).proof, "partial");
});

test("a tool of a server without values needs its whole name on the screen of Droid", async () => {
  askTool("mcp__shop__order", {});
  for (const [row, expected] of [["shop go", "partial"], ["shop", "partial"], ["shop order_all", "partial"], ["shop order", "whole"]]) {
    assert.equal((await proofOfText(`TOOL\r\n${row}\r\nAllow?`)).proof, expected, row);
  }
});

test("another tool with a command says which part the app doesn't know", async () => {
  askTool("Deploy", { command: "touch made-by-test.txt", env: "production" });
  const found = await proofOf();
  assert.deepEqual([found.proof, found.unknown], ["partial", ['env: "production"']]);
});
