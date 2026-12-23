import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const { isSilent, SilentStarts } = await import("../mods/bots/silent-starts.js");
const { followStarts, readBot } = await import("../mods/bots/team.js");

const realNow = Date.now;
const edge = "─".repeat(60);
const empty = `${edge}\n❯ \n${edge}\n  auto mode on`;
let ahead;
let starts;
let screen;
let next;

const did = (name) => world.hc.filter(([command]) => command === name).length;

async function pass(seconds) {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    followStarts(["writer"]);
    const work = [];
    starts.follow([readBot("writer")], { spawn: (run) => work.push(run()) });
    await Promise.all(work);
  }
}

beforeEach(async () => {
  await prepare();
  ahead = 0;
  screen = () => empty;
  next = "starting";
  starts = new SilentStarts();
  const begin = realNow();
  Date.now = () => begin + ahead;
  Object.assign(world, {
    shared: { ...world.shared, "bots.agents": { writer: "claude" } },
    bots: { writer: "starting" },
    addresses: { writer: "t1" },
    hc: [],
    knownAgents: [{ key: "claude", installed: true, run: ["claude"] }],
    paint: () => ({ stdout: screen() }),
    answerHc: ([name]) => {
      if (name === "read") return { stdout: JSON.stringify({ text: screen() }) };
      if (name === "get") return { stdout: JSON.stringify({ created_ms: begin }) };
      if (name === "kill") world.bots.writer = "offline";
      if (name !== "run") return null;
      world.addresses.writer = `t${did("run") + 1}`;
      world.bots.writer = next;
      return { stdout: JSON.stringify({ address: world.addresses.writer }) };
    },
  });
  followStarts(["writer"]);
});

afterEach(async () => {
  Date.now = realNow;
  Object.assign(world, { paint: null, answerHc: null, addresses: null, knownAgents: null, shared: {} });
  await cleanUp();
});

test("a bot that started and never told its state restarts once, and works after it", async () => {
  next = "idle";
  await pass(9);
  assert.equal(did("kill"), 0);
  await pass(30);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status, isSilent(readBot("writer"))], [1, 1, "idle", false]);
});

test("a second silent start doesn't restart again, and the conversation says why", async () => {
  await pass(120);
  assert.deepEqual([did("kill"), did("run"), isSilent(readBot("writer"))], [1, 1, true]);
});

test("a bot that reported its state can restart again in another silent start", async () => {
  next = "idle";
  await pass(40);
  await pass(1);
  world.bots.writer = "offline";
  await pass(1);
  Object.assign(world, { addresses: { writer: "t9" } });
  world.bots.writer = "starting";
  await pass(40);
  assert.equal(did("kill"), 2);
});

for (const [what, painted] of [
  ["a question", () => `${edge}\n  Do you trust this folder?\n  ❯ Yes\n    No`],
  ["text not sent", () => `${edge}\n❯ my text\n${edge}\n  auto mode on`],
  ["work in progress", () => `${edge}\n❯ \n${edge}\n  auto mode on · esc to interrupt`],
  ["a screen that changes", () => `Working ${ahead}\n${empty}`],
]) {
  test(`${what} in the terminal keeps the bot open`, async () => {
    screen = painted;
    await pass(60);
    assert.equal(did("kill"), 0);
  });
}
