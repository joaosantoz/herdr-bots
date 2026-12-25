import "./support/register.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { appHome, world } from "./support/herdr.mjs";

const { PhoneQuestions } = await import("../mods/bots/phone-questions.js");
const { projectFolder } = await import("../mods/bots/transcript.js");
const { readBot } = await import("../mods/bots/team.js");
const { whileAnswering } = await import("../mods/bots/questions.js");

const line = "─".repeat(60);
const folder = join(appHome(), "bots-phone");
const project = () => projectFolder(`${world.home}/botz/ana`);
const color = { question: "Do you want to use red or blue for the button?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "Strong" }, { label: "Blue", description: "Calm" }] };
const pages = { question: "Which pages?", header: "Pages", multiSelect: true, options: [{ label: "Home", description: "First" }, { label: "Board", description: "Cards" }] };
const footer = ["", "  ↑/↓ to navigate · enter to select · esc to cancel"];
const rows = (options, cursor, marks) => options.flatMap(({ label, description }, index) => [`  ${index === cursor ? "❯" : " "} ${index + 1}. ${marks ? `[${marks[index] ?? " "}] ` : ""}${label}`, ...(description ? [`       ${marks ? "    " : ""}${description}`] : [])]);
const free = { label: "Type something else" };
const single = (cursor = 0, asked = color) => [line, `  Ask · ${asked.header}`, "", `  ${asked.question}`, "", ...rows([...asked.options, free], cursor), ...footer].join("\n");
const many = (marks = [], cursor = 0, typed = free.label, last = "Submit") => [line, "  Ask · Pages", "", "  Which pages?", "", ...rows([...pages.options, { label: typed }], cursor, marks), `  ${cursor === 3 ? "❯" : " "}    ${last}`, ...footer].join("\n");
const review = [line, "  Ask  Color ✔   Pages ✔   Submit", "", "  Color:  Red", "  Pages:  Home", "", "  ❯ 1. Submit answers", "    2. Cancel", ...footer].join("\n");
const command = [line, " Bash command", "", "   ls", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"].join("\n");

let screen;
let pending;
let cursor;
let onEnter;
const cx = { spawn: (work) => pending.push(work()) };
const settings = () => JSON.parse(readFileSync(join(folder, "config.json"), "utf8"));
const presses = () => world.hc.filter(([name]) => ["keys", "send"].includes(name));

function openTools(...tools) {
  mkdirSync(project(), { recursive: true });
  writeFileSync(join(project(), "s.jsonl"), `${JSON.stringify({ type: "assistant", message: { content: tools.map(([name, input], index) => ({ type: "tool_use", id: `tool${index}`, name, input })) } })}\n`);
}
const asks = (...questions) => ["AskUserQuestion", { questions }];

beforeEach(() => {
  [folder, project()].forEach((path) => rmSync(path, { recursive: true, force: true }));
  mkdirSync(join(folder, "answers"), { recursive: true });
  mkdirSync(`${world.home}/botz/ana`, { recursive: true });
  writeFileSync(join(folder, "config.json"), JSON.stringify({ enabled: true, since: 0 }));
  [pending, cursor] = [[], 0];
  screen = () => single(cursor);
  onEnter = () => (screen = () => "working");
  openTools(asks(color));
  Object.assign(world, { shared: { "bots.agents": { ana: "claude" } }, bots: { ana: "blocked" }, hc: [], failedHc: null, notified: [], screen: () => screen() });
  world.sleep = async () => ({ code: 0, stdout: "", stderr: "" });
  world.writeTextFile = (path, text, expected) => {
    if (readFileSync(path, "utf8") !== expected) throw new Error("The file changed outside Herdr");
    writeFileSync(path, text);
  };
  world.onHc = ([name, ...rest]) => {
    if (name === "send") onEnter(rest.at(-1));
    if (name !== "keys") return;
    cursor += rest.filter((key) => key === "down").length - rest.filter((key) => key === "up").length;
    if (rest.includes("enter")) onEnter();
  };
});

const shown = async (questions = new PhoneQuestions()) => (await questions.shown(readBot("ana"))).question;

async function answer(changes = {}, questions = new PhoneQuestions()) {
  const given = { id: randomUUID(), bot: "ana", question: (await shown())?.id ?? "0", option: 1, time: Date.now(), state: "waiting", ...changes };
  writeFileSync(join(folder, "answers", `${given.id}.json`), JSON.stringify(given));
  await questions.deliver(settings(), cx, async () => {});
  await Promise.all(pending.splice(0));
  const { answered } = await questions.shown(readBot("ana"));
  assert.ok(!answered || answered.id === given.id);
  return answered?.outcome;
}

test("a question shows its text and options, and the answer presses the one chosen, once", async () => {
  const question = await shown();
  assert.equal(question.text, color.question);
  assert.deepEqual(question.options.map(({ label, free }) => [label, free]), [["Red", false], ["Blue", false], ["Type something else", true]]);
  const questions = new PhoneQuestions();
  assert.equal(await answer({}, questions), "answered");
  assert.deepEqual(presses().map((args) => args.at(-1)), ["down", "enter"]);
  await questions.deliver(settings(), cx, async () => {});
  await Promise.all(pending.splice(0));
  assert.equal(presses().length, 2);
  assert.deepEqual(readdirSync(join(folder, "answers")), []);
});

test("another answer is typed in the option that takes text, and only there", async () => {
  assert.equal(await answer({ option: 0, text: "green" }), "changed");
  assert.equal(await answer({ option: 2 }), "changed");
  assert.deepEqual(presses(), []);
  assert.equal(await answer({ option: 2, text: "green" }), "answered");
  assert.equal(presses().at(-1).at(-1), "green");
});

test("a permission is never shown nor answered, also when a question is open beside it", async () => {
  screen = () => command;
  for (const tools of [[["Bash", { command: "ls" }]], [asks(color), ["Bash", { command: "ls" }]], [asks({ ...color, question: "ls Do you want to proceed?", options: [{ label: "Yes" }, { label: "No" }] })]]) {
    openTools(...tools);
    assert.equal(await shown(), null);
    assert.equal(await answer({ option: 0 }), "changed");
  }
  assert.deepEqual(presses(), []);
});

test("a permission drawn like a question is refused while its tool is open", async () => {
  const fake = { question: "touch x Do you want to proceed?", header: "Color", options: [{ label: "Yes" }, { label: "No" }] };
  screen = () => [line, "  Ask · Color", "  touch x", "  Do you want to proceed?", "  ❯ 1. Yes", "    2. No"].join("\n");
  openTools(asks(fake), ["Bash", { command: "touch x" }]);
  assert.equal(await shown(), null);
  openTools(asks(fake));
  assert.ok(await shown());
});

test("only the question that Claude Code has open, with the same options, is shown", async () => {
  for (const other of [{ ...color, question: "Another?" }, { ...color, options: [color.options[0]] }, { ...color, options: [color.options[0], { label: "Green" }] }]) {
    openTools(asks(other));
    assert.equal(await shown(), null);
  }
  openTools(asks(color), asks(color));
  assert.equal(await shown(), null);
  openTools(asks(color));
  screen = () => single().replace("  Ask · Color\n", "");
  assert.equal(await shown(), null);
  screen = () => single();
  openTools(asks(color));
  world.shared["bots.agents"].ana = "devin";
  assert.equal(await shown(), null);
});

test("several choices are marked one by one, and each mark asks for a new reading", async () => {
  let marks = [];
  openTools(asks(pages));
  screen = () => many(marks, cursor);
  onEnter = () => (marks = ["✔"]);
  const before = (await shown()).id;
  assert.equal(await answer({ option: 0 }), "answered");
  assert.deepEqual((await shown()).options.map(({ label, checked }) => [label, checked]), [["Home", true], ["Board", false], ["Type something else", false], ["Submit", null]]);
  assert.equal(await answer({ option: 0, question: before }), "changed");
});

test("a form still shows with a typed choice and in its review", async () => {
  openTools(asks(color, pages));
  screen = () => many([" ", " ", "✔"], 3, "only the footer", "Next");
  assert.equal((await shown()).options.length, 4);
  screen = () => review;
  assert.deepEqual((await shown()).options.map(({ label }) => label), ["Submit answers", "Cancel"]);
  openTools(asks(color));
  assert.equal(await shown(), null);
});

test("a question that changed, right before the key too, is not answered", async () => {
  const { id } = await shown();
  screen = () => single(cursor, { ...color, question: "Other?" });
  openTools(asks({ ...color, question: "Other?" }));
  assert.equal(await answer({ question: id }), "changed");
  assert.deepEqual(presses(), []);
  world.onHc = ([name, ...rest]) => {
    if (name === "keys" && rest.includes("down")) {
      cursor = 1;
      openTools(asks({ ...color, question: "Other?" }), asks({ ...color, question: "Other?" }));
    }
  };
  assert.equal(await answer(), "changed");
  assert.ok(!presses().some((args) => args.includes("enter")));
});

test("an old answer, one from before the page was turned on, and one after it was turned off are not given", async () => {
  assert.equal(await answer({ time: Date.now() - 31_000 }), "late");
  writeFileSync(join(folder, "config.json"), JSON.stringify({ enabled: true, since: Date.now() + 60_000 }));
  assert.equal(await answer(), "late");
  writeFileSync(join(folder, "config.json"), JSON.stringify({ enabled: true, since: 0 }));
  world.onHc = ([name, ...rest]) => {
    if (name !== "keys" || !rest.includes("down")) return;
    cursor = 1;
    writeFileSync(join(folder, "config.json"), JSON.stringify({ enabled: false, since: 0 }));
  };
  assert.equal(await answer(), "changed");
  assert.ok(!presses().some((args) => args.includes("enter")));
});

test("an answer that was going out when Herdr closed is never given again", async () => {
  assert.equal(await answer({ state: "taken" }), undefined);
  assert.equal(await answer({ state: "taken", time: Date.now() - 61_000 }), "unsure");
  assert.deepEqual(presses(), []);
});

test("two lists open at the same time give an answer only once", async () => {
  const given = { id: randomUUID(), bot: "ana", question: (await shown()).id, option: 1, time: Date.now(), state: "waiting" };
  writeFileSync(join(folder, "answers", `${given.id}.json`), JSON.stringify(given));
  await Promise.all([new PhoneQuestions(), new PhoneQuestions()].map((questions) => questions.deliver(settings(), cx, async () => {})));
  await Promise.all(pending.splice(0));
  assert.equal(presses().filter((args) => args.includes("enter")).length, 1);
});

test("the phone doesn't answer while the app answers the same bot", async () => {
  await whileAnswering(readBot("ana"), async () => assert.equal(await answer(), "changed"));
  assert.deepEqual(presses(), []);
  assert.equal(existsSync(join(folder, "answers")), true);
});

test("a typed answer with keys or a command of the agent is refused before anything is pressed", async () => {
  for (const text of ["\x1b[20\x1b[201~1~\x1b[A\x1b[13u", "a\rb", "!ls", "/permissions"]) assert.equal(await answer({ option: 2, text }), "invalid");
  assert.deepEqual(presses(), []);
});

test("a question that is cut or has a drawing with dashes is not shown, also when its text is the same", async () => {
  const drawn = (first) => ({ ...color, question: `${first}\n  ${color.question}` });
  for (const [onScreen, open, isShown] of [[drawn("Colors"), drawn("Colors"), true], [drawn("↓ 5 more lines"), drawn("↓ 5 more lines"), false], [drawn("╌".repeat(20)), color, false]]) {
    openTools(asks(open));
    screen = () => single(0, onScreen);
    assert.equal(Boolean(await shown()), isShown, onScreen.question);
  }
});

test("nothing is answered while the bot restarts, nor when the answer can't be taken", async () => {
  world.shared["bots.held"] = { ana: { id: "x", until: Date.now() + 60_000 } };
  assert.equal(await answer(), "changed");
  delete world.shared["bots.held"];
  world.writeTextFile = () => {
    throw new Error("The file changed outside Herdr");
  };
  assert.equal(await answer(), undefined);
  assert.deepEqual(presses(), []);
});
