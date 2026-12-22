import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
const { world } = await import("herdr");
const { followStarts, readBot } = await import("../mods/bots/team.js");
const { parseQuestion } = await import("../mods/bots/question.js");
const realNow = Date.now;
const after = (seconds) => {
  Date.now = () => realNow() + seconds * 1000;
  followStarts(["writer", "reviewer"]);
  return ["writer", "reviewer"].map((name) => readBot(name).status);
};
beforeEach(() => {
  Object.assign(world, { shared: {}, bots: {} });
  followStarts(["writer", "reviewer"]);
});

test("a bot that doesn't finish starting in 10 seconds needs the user, until it reports", () => {
  world.bots = { writer: "starting", reviewer: "idle" };
  assert.deepEqual(after(0), ["starting", "idle"]);
  assert.deepEqual(after(9), ["starting", "idle"]);
  assert.deepEqual(after(11), ["blocked", "idle"]);
  assert.deepEqual(after(60), ["blocked", "idle"]);
  world.bots.writer = "idle";
  assert.deepEqual(after(61), ["idle", "idle"]);
});
test("each start has its own 10 seconds", () => {
  world.bots = { writer: "starting" };
  after(100);
  world.bots = { writer: "offline" };
  after(105);
  world.bots = { writer: "starting" };
  assert.deepEqual(after(112), ["starting", "offline"]);
  assert.deepEqual(after(123), ["blocked", "offline"]);
});
test("the question about files outside the folder can be answered in the conversation", () => {
  const screen = [
    "─".repeat(40),
    "  Allow external CLAUDE.md file imports?",
    "",
    "  External imports:",
    "    /bots/TEAM.md",
    "",
    "  ❯ No, disable external imports",
    "    Yes, allow external imports",
    "",
    "  enter to confirm · esc to disable",
  ].join("\n");
  const { text, options } = parseQuestion(screen);
  assert.equal(text, "Allow external CLAUDE.md file imports?\nExternal imports:\n  /bots/TEAM.md");
  assert.deepEqual(options.map(({ label, current }) => [label, current]), [["No, disable external imports", true], ["Yes, allow external imports", false]]);
});
