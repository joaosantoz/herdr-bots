import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { BotsChat } = await import("../mods/bots/chat.js");
const { Questions } = await import("../mods/bots/questions.js");
const { answerQuestion, parseQuestion } = await import("../mods/bots/question.js");
const { readBot } = await import("../mods/bots/team.js");

const pending = [];
const cx = {
  notify() {},
  spawn(work) {
    const run = work(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {}, after() {} },
};
const transcript = () => `${world.home}/.claude/projects/${`${world.home}/botz/editor`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const question = (chosen) => ["─".repeat(20), " Ask · Color", " Which color?", ...["Red", "Blue", "Type something else"].map((label, index) => ` ${index === chosen ? "❯" : " "} ${index + 1}. ${label}`)].join("\n");
let chat;
async function deliver(text) {
  chat.enqueue("editor", text, null);
  chat.deliverWaiting(cx);
  await Promise.all(pending.splice(0));
}

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  mkdirSync(transcript(), { recursive: true });
  Object.assign(world, {
    shared: { "bots.agents": { editor: "claude" } },
    bots: { editor: "idle" },
    hc: [],
    onHc: null,
    screen: null,
    notified: [],
    props: { botsRoot: "~/botz" },
  });
  chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = "editor";
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a message that ends with a name gets one space, so that Enter sends it", async () => {
  for (const text of ["ask @nilo", "@nilo", "first line\n@nilo", "see @docs/guide.md", "see @docs/", "/compact keep @nilo"]) {
    world.hc = [];
    await deliver(text);
    assert.deepEqual(sent(), [`${text} `]);
  }
});
test("any other message goes exactly as it was written", async () => {
  for (const text of ["ask nilo", "@nilo, look", "write to a@b.co", "@", "/compact", "/cost", "two\nlines"]) {
    world.hc = [];
    await deliver(text);
    assert.deepEqual(sent(), [text]);
  }
});
test("the message leaves the pending list when it appears in the conversation, with or without the space", async () => {
  for (const ending of ["", " "]) {
    await deliver("ask @nilo");
    assert.deepEqual(chat.outgoingOf("editor").map(({ text, state }) => [text, state]), [["ask @nilo", "sent"]]);
    appendFileSync(`${transcript()}/s.jsonl`, `${JSON.stringify({ type: "user", uuid: `u${ending.length}`, timestamp: new Date().toISOString(), message: { content: `ask @nilo${ending}` } })}\n`);
    await chat.load("editor", cx);
    assert.deepEqual(chat.outgoingOf("editor"), []);
  }
  assert.equal(chat.items.filter((item) => item.kind === "mine").length, 2);
});
test("an answer to a question that ends with a name is sent as it was written", async () => {
  let chosen = 0;
  let answered = false;
  world.screen = () => (answered ? "❯ " : question(chosen));
  world.onHc = ([name, ...rest]) => {
    if (name === "keys") chosen += rest.filter((key) => key === "down").length;
    if (name === "send") answered = true;
  };
  await answerQuestion(readBot("editor"), parseQuestion(question(0)), 2, "ask @nilo");
  assert.deepEqual(world.hc.find(([name]) => name === "send"), ["send", "--force", "--json", "--", "t-editor", "ask @nilo"]);
});
