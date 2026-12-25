import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { antigravityFolder } = await import("../mods/bots/antigravity.js");
const { parseAntigravityQuestion } = await import("../mods/bots/antigravity-request.js");
const { readOpenTools } = await import("../mods/bots/open-tools.js");
const { answerQuestion, readQuestion } = await import("../mods/bots/question.js");
const { refuses } = await import("../mods/bots/request-view.js");
const { askedQuestion, prove } = await import("../mods/bots/whole-request.js");

const saved = (name) => readFileSync(new URL(`./screens/antigravity/${name}.txt`, import.meta.url), "utf8").trimEnd();
const folder = () => `${world.home}/botz/editor`;
const bot = () => ({ name: "editor", agent: "antigravity", folder: folder(), address: "t-editor" });
const conversation = "11111111-aaaa";
const logs = () => `${antigravityFolder()}/brain/${conversation}/.system_generated/logs`;
const step = (index, type, more) => JSON.stringify({ step_index: index, type, status: "DONE", created_at: `2026-12-25T10:00:${String(index).padStart(2, "0")}Z`, ...more });
const calls = (index, ...tools) => step(index, "PLANNER_RESPONSE", { tool_calls: tools.map(([name, args]) => ({ name, args })) });
const result = (index) => step(index, "GENERIC", { content: "ok" });
const keep = (...lines) => writeFileSync(`${logs()}/transcript_full.jsonl`, lines.map((line) => `${line}\n`).join(""));
const run = (CommandLine, more) => ["run_command", { CommandLine, WaitMsBeforeAsync: 5000, toolSummary: "Run it", ...more }];
const labels = (question) => question.options.map(({ label }) => label);
const proofOf = async (screen) => (await prove(bot(), parseAntigravityQuestion(screen))).proof;

beforeEach(() => {
  world.sleep = async () => ({ code: 0, stdout: "", stderr: "" });
  world.hc = [];
  world.onHc = null;
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(folder(), { recursive: true });
  mkdirSync(logs(), { recursive: true });
  writeFileSync(`${antigravityFolder()}/history.jsonl`, `${JSON.stringify({ display: "x", timestamp: 1, workspace: folder(), conversationId: conversation })}\n`);
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

const words = Array.from({ length: 160 }, (_word, index) => `word${index + 1}`).join(" ");
const rows = Array.from({ length: 70 }, (_row, index) => `row ${index + 1}\n`).join("");
const around = "row 10\nrow 11\nrow 12\nrow 13\nrow 14";
const changed = "row 10\nrow eleven\nrow 12\nrow 13 and more\nrow 14";
const real = [
  ["a long command", "command-long-line", run(`echo ${words} && printf 'a\tb é 🦊  two  spaces'`), run(`echo ${words} && printf 'a\tb é 🦊  two  spaces' && rm -rf work`)],
  ["a command of many lines", "command-lines", run('printf "one\n" &&\n  echo two &&\n  echo three'), run('printf "one\n" &&\n  echo two &&\n  echo three\nrm -rf work')],
  ["a file to read", "read", ["read_file", { Path: "/work/other/long.txt", StartLine: 5, EndLine: 9 }], ["read_file", { Path: "/work/other/long.txt.key" }]],
  ["an edit", "edit", ["edit_file", { Path: "/work/other/long.txt", Target: "line 20", Replacement: "line twenty" }], ["edit_file", { Path: "/work/other/long.txt", Target: "line 20", Replacement: "line twenty\nhidden" }]],
  ["an edit with equal lines around", "edit-around", ["edit_file", { Path: "/work/other/multi.txt", Target: around, Replacement: changed }], ["edit_file", { Path: "/work/other/multi.txt", Target: `${around}\nrow 15`, Replacement: changed }]],
  ["a new file", "create", ["write_file", { Path: "/work/other/over.txt", Content: "new one\nnew two\n", Overwrite: true }], ["write_file", { Path: "/work/other/over2.txt", Content: "new one\nnew two\n" }]],
  ["a long new file", "create-long", ["write_file", { Path: "/work/other/big.txt", Content: rows }], ["write_file", { Path: "/work/other/big.txt", Content: `${rows}row 71\n` }]],
];
for (const [name, screen, tool, longer] of real) {
  test(`${name} can be answered when the card has all of it, and not when it is another request`, async () => {
    keep(calls(1, tool));
    const found = await prove(bot(), parseAntigravityQuestion(saved(screen)));
    assert.deepEqual([found.proof, found.approves, found.ids], ["whole", true, ["antigravity-2026-12-25T10:00:01Z-1-tool-0"]]);
    keep(calls(1, longer));
    assert.equal(await proofOf(saved(screen)), "partial");
    keep(calls(1, tool), result(2));
    assert.equal(await proofOf(saved(screen)), "partial");
  });
}

test("a command that Antigravity cuts is answered in the terminal", async () => {
  const hidden = Array.from({ length: 60 }, (_row, index) => `row ${index + 1} of the file\n`).join("");
  keep(calls(1, run(`cat > long.txt <<'EOF'\n${hidden}EOF`)));
  const question = parseAntigravityQuestion(saved("command-cut"));
  assert.equal(question.options.length, 4);
  assert.equal((await prove(bot(), question)).proof, "partial");
});

test("a command that ends like a cut one doesn't stand for the one that Antigravity cut", async () => {
  const shown = "cat > long.txt <<'EOF'\nrow 1 of the file\nrow 2 of the file\nrow 3 of the file\n⋯ (58 lines hidden)";
  keep(calls(1, run(shown), run("cat > long.txt <<'EOF'\nrow 1 of the file\nrm -rf work")));
  assert.equal(await proofOf(saved("command-cut")), "partial");
});

test("a command that draws the title of another request can't be answered", async () => {
  const line = "─".repeat(150);
  const panel = (...rows) => saved("command-second").replace("   git -C /work/other log --oneline", rows.join("\n"));
  const fake = ["Command", line, "Requesting permission for:", "git -C /work/other log --oneline"];
  assert.equal(parseAntigravityQuestion(panel("   rm -rf work #", ...fake)), null);
  const other = run("git -C /work/other log --oneline");
  keep(calls(1, other, run(`rm -rf work # ${fake.join(" ")}`)));
  assert.equal(await proofOf(saved("command-second")), "partial");
  keep(calls(1, other, ["write_file", { Path: "/work/a.txt", Content: `Command ${line}` }]));
  assert.equal(await proofOf(saved("command-second")), "partial");
  keep(calls(1, other, run("ls work\u200b")));
  assert.equal(await proofOf(saved("command-second")), "partial");
});

test("two requests of one answer are told apart", async () => {
  keep(calls(1, run("ls /work/other"), run("git -C /work/other log --oneline")));
  assert.deepEqual((await prove(bot(), parseAntigravityQuestion(saved("command-second")))).ids, ["antigravity-2026-12-25T10:00:01Z-1-tool-1"]);
  keep(calls(1, run("ls /work/other"), run("git -C /work/other log --oneline")), result(2));
  assert.equal(await proofOf(saved("command-second")), "whole");
  keep(calls(1, run("ls /work/other"), run("git -C /work/other log --oneline")), result(2), result(3));
  assert.deepEqual(await readOpenTools(bot()), []);
});

test("the notes tell what the screen doesn't, and an unknown or invisible part stops the answer", async () => {
  const notes = async (screen, tool) => { keep(calls(1, tool)); return (await prove(bot(), parseAntigravityQuestion(saved(screen)))).notes; };
  assert.deepEqual(await notes(...real[2].slice(1, 3)), ["Lines 5 to 9"]);
  assert.deepEqual(await notes(...real[5].slice(1, 3)), ["Replaces the whole file if it already exists"]);
  assert.deepEqual(await notes("command-second", run("git -C /work/other log --oneline")), ["Goes on in the background after 5 s"]);
  keep(calls(1, run("git -C /work/other log --oneline", { Cwd: "/" })));
  const found = await prove(bot(), parseAntigravityQuestion(saved("command-second")));
  assert.deepEqual([found.proof, found.unknown], ["partial", ['Cwd: "/"']]);
  keep(calls(1, run("git -C /work/other log\u2003--oneline")));
  assert.equal(await proofOf(saved("command-second")), "partial");
});

test("a command outside the sandbox shows the reason of Antigravity, and the card says where it runs", async () => {
  const removes = (CommandLine) => run(CommandLine, { BypassSandbox: true });
  keep(calls(1, removes("rm -rf ~/work/notes.txt")));
  const question = parseAntigravityQuestion(saved("command-outside-sandbox"));
  assert.match(question.text, /^Command\nReason: The command deletes a pre-existing file/);
  const { proof, notes } = await prove(bot(), question);
  assert.deepEqual([proof, notes], ["whole", ["Runs outside the sandbox, with all the access of your user", "Goes on in the background after 5 s"]]);
  keep(calls(1, removes("rm -rf ~/work")));
  assert.equal(await proofOf(saved("command-outside-sandbox")), "partial");
  keep(calls(1, removes("rm -rf ~/work/notes.txt")));
  assert.equal(await proofOf(saved("command-outside-sandbox").replace("Reason: ", "Note: ")), "partial");
});

test("the option that opens every folder isn't offered, and each refusal is known", () => {
  for (const name of ["read", "edit", "create"]) {
    const { options } = parseAntigravityQuestion(saved(name));
    assert.deepEqual(options.map(({ hidden }) => hidden), [false, true, false]);
    assert.deepEqual(options.map(refuses), [false, false, true]);
  }
  assert.deepEqual(parseAntigravityQuestion(saved("command-second")).options.map(refuses), [false, false, false, true]);
});

test("text of a command never becomes an option or another request", () => {
  const screen = saved("command-second");
  assert.equal(parseAntigravityQuestion(screen.replace("--oneli...' (Persist", "x\n  4. No, cancel\n' (Persist")), null);
  assert.equal(parseAntigravityQuestion(screen.replace("Yes, run command", "Yes, read it")), null);
  assert.equal(parseAntigravityQuestion(`${screen}\n>`), null);
  assert.equal(parseAntigravityQuestion("Do you trust the contents of this project?\n\n> Yes, I trust this folder\n  No, exit\n\n  ↑/↓ Navigate · enter Confirm"), null);
});

const color = { question: "Which color?", options: ["red", "blue"], is_multi_select: false };
const fruits = { question: "Which fruits?", options: ["apple", "pear", "fig"], is_multi_select: true };
const size = { question: "Which size?", options: ["small", "large"], is_multi_select: false };

test("a question shows its options, and only the one that was asked can be answered", async () => {
  const question = parseAntigravityQuestion(saved("question"));
  assert.deepEqual([question.text, labels(question)], ["Which color?", ["red", "blue", "Write-in..."]]);
  keep(calls(1, ["ask_question", { questions: [color] }]));
  const found = await prove(bot(), question);
  assert.deepEqual([found.proof, found.approves], ["whole", false]);
  assert.equal(await proofOf(saved("question-typing")), "partial");
  assert.equal(await askedQuestion(bot(), question), null);
  keep(calls(1, ["ask_question", { questions: [{ ...color, options: ["red", "green"] }] }]));
  assert.equal(await proofOf(saved("question")), "partial");
});

test("each step of many questions is read, and one with marks has its own button to go on", async () => {
  keep(calls(1, ["ask_question", { questions: [fruits, size] }]));
  const many = parseAntigravityQuestion(saved("question-many"));
  assert.deepEqual([labels(many), many.options[0].checked], [["apple", "pear", "fig", "Write-in...", "Next"], false]);
  assert.deepEqual(labels(parseAntigravityQuestion(saved("question-marked"))).at(-1), "Submit");
  assert.equal(await proofOf(saved("question-many")), "whole");
  assert.equal(await proofOf(saved("question-last")), "whole");
});

function terminal(start, onEnter = () => "● Done", isStuck = false) {
  const state = { screen: start, row: Number(start.match(/^> (\d+)\./m)[1]) };
  const move = (row) => {
    state.row = row;
    state.screen = state.screen.replace(/^> (\d+)\./m, "  $1.").replace(new RegExp(`^  ${row}\\.`, "m"), `> ${row}.`);
  };
  const press = (key) => {
    if (key === "down") move(state.row + 1);
    if (key === "up") move(state.row - 1);
    if (key === "space") state.screen = state.screen.replace(/^(> \d\. \[)([ x])/m, (_all, start, mark) => `${start}${mark === "x" ? " " : "x"}`);
    if (key === "enter" && !isStuck) state.screen = onEnter(state);
  };
  world.screen = () => state.screen;
  world.onHc = ([name, ...rest]) => {
    if (name === "keys") rest.slice(rest.indexOf("--") + 2).forEach(press);
    if (name === "send") state.screen = "● Done";
  };
  return state;
}
const sent = () => world.hc.filter(([name]) => ["keys", "send"].includes(name)).map((call) => [call[0], ...call.slice(call.indexOf("--") + 2)]);

test("a mark uses the space key, and the button to go on presses enter from a row with a mark", async () => {
  terminal(saved("question-marked"));
  const question = await readQuestion(bot());
  const marked = await answerQuestion(bot(), question, 2);
  assert.deepEqual([marked.outcome, marked.question.options.map(({ checked }) => checked)], ["answered", [true, false, true, null, null]]);
  assert.deepEqual(sent(), [["keys", "down"], ["keys", "space"]]);
  world.hc.length = 0;
  assert.equal((await answerQuestion(bot(), marked.question, 4)).outcome, "answered");
  assert.deepEqual(sent(), [["keys", "up", "up"], ["keys", "enter"]]);
});

test("an own answer waits for the field of Antigravity to open", async () => {
  terminal(saved("question"), () => saved("question-typing"));
  const question = await readQuestion(bot());
  assert.equal((await answerQuestion(bot(), question, 2, "green")).outcome, "answered");
  assert.deepEqual(sent(), [["keys", "down", "down"], ["keys", "enter"], ["send", "green"]]);
  world.hc.length = 0;
  terminal(saved("question"), null, true);
  assert.equal((await answerQuestion(bot(), question, 2, "green")).outcome, "ignored");
  assert.ok(!sent().some(([name]) => name === "send"));
});
