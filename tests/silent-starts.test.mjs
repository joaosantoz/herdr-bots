import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cleanUp, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const { query } = await import("../mods/bots/database.js");
const { shown, marked } = await import("./support/hc-shapes.mjs");
const { CutRestarts } = await import("../mods/bots/cut-restarts.js");
const { isSilent, mayStillRestart, SilentStarts } = await import("../mods/bots/silent-starts.js");
const { followStarts, openTerminal, problemWithStart, readBot } = await import("../mods/bots/team.js");
const { runsInBackground } = await import("../mods/bots/subagents.js");

const realNow = Date.now;
const edge = "─".repeat(60);
const empty = `${edge}\n❯ \n${edge}\n  auto mode on`;
let ahead;
let starts;
let screen;
let next;
let failures;
let labels;
let cut;
let marks;
let closedAt;

const project = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const background = () => ({ type: "user", timestamp: new Date(realNow() + 1000).toISOString(), toolUseResult: { backgroundTaskId: "b1" }, message: { content: [{ type: "tool_result", tool_use_id: "c1", content: "running" }] } });
const did = (name) => world.hc.filter(([command]) => command === name).length;

async function pass(seconds) {
  for (let second = 0; second < seconds; second += 1) {
    ahead += 1000;
    followStarts(["writer"]);
    const work = [];
    cut.follow({ spawn: (run) => work.push(run()) });
    starts.follow([readBot("writer")], { spawn: (run) => work.push(run()) });
    await Promise.all(work);
  }
}

beforeEach(async () => {
  await prepare();
  ahead = 0;
  screen = () => empty;
  next = "starting";
  failures = 0;
  labels = [];
  starts = new SilentStarts();
  cut = new CutRestarts();
  marks = {};
  closedAt = null;
  const begin = realNow();
  Date.now = () => begin + ahead;
  Object.assign(world, {
    shared: { ...world.shared, "bots.agents": { writer: "claude" } },
    bots: { writer: "starting" },
    addresses: { writer: "t1" },
    hc: [],
    notified: [],
    knownAgents: [{ key: "claude", installed: true, run: ["claude"] }],
    paint: () => ({ stdout: screen() }),
    answerHc: ([name, ...options]) => {
      if (name === "read") return { stdout: JSON.stringify({ text: screen() }) };
      if (name === "ls" && options.includes("--label")) {
        const label = options.at(-1);
        return { stdout: JSON.stringify({ terminals: labels.filter((candidate) => candidate === label).map(() => ({})) }) };
      }
      if (name === "ls") return { stdout: JSON.stringify({ terminals: world.bots.writer === "offline" ? [] : [{ state: "live", name: "writer", cwd: readBot("writer").folder, address: world.addresses.writer }] }) };
      if (name === "label") {
        const [address, label] = options.slice(-2);
        marks[address] = marked({ labels: marks[address] }, label.split("=")).labels;
      }
      if (name === "get") {
        const address = options.at(-1);
        const isLive = world.bots.writer !== "offline" && world.addresses.writer === address;
        return { stdout: JSON.stringify(shown({ address, name: "writer", cwd: readBot("writer").folder, state: isLive ? "live" : "finished", created_ms: begin, finished_ms: isLive ? null : closedAt, labels: marks[address] })) };
      }
      if (name === "kill") {
        world.bots.writer = "offline";
        closedAt = Date.now();
      }
      if (name !== "run") return null;
      if (failures-- > 0) return { code: 1, stderr: "no space left" };
      labels.push(options.find((option) => option.startsWith("herdr-bots.start=")));
      world.addresses.writer = `t${did("run") + 1}`;
      world.bots.writer = next;
      return { stdout: JSON.stringify({ address: world.addresses.writer }) };
    },
  });
  followStarts(["writer"]);
});

afterEach(async () => {
  Date.now = realNow;
  Object.assign(world, { paint: null, answerHc: null, addresses: null, apps: null, knownAgents: null, shared: {} });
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

test("the first thing that a terminal says is a state, and then its program runs in the same process", async () => {
  await openTerminal(readBot("writer"));
  const [program, ...args] = world.hc.at(-1).slice(world.hc.at(-1).indexOf("--") + 1, -1);
  const output = execFileSync(program, [...args, "sh", "-c", "echo $PPID; printf 'my  words'"], { encoding: "utf8" });
  assert.equal(output, `\x1b]7501;state=working:app=herdr-bots\x1b\\${process.pid}\nmy  words`);
});

test("the first state is still a start, until the agent tells its own", async () => {
  Object.assign(world, { bots: { writer: "working" }, apps: { writer: "herdr-bots" }, shared: { ...world.shared, "bots.stuck": [] } });
  assert.equal(readBot("writer").status, "starting");
  world.apps.writer = "claude-code";
  assert.equal(readBot("writer").status, "working");
});

test("a new terminal that fails once is tried again", async () => {
  failures = 1;
  next = "idle";
  await pass(40);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status, world.notified.length], [1, 2, "idle", 0]);
});

test("a new terminal that fails twice says it once, and doesn't try for ever", async () => {
  failures = 9;
  await pass(120);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status, world.notified.length], [1, 2, "offline", 1]);
});

test("a terminal that can't be read gives one notice, and another one after it was read", async () => {
  const answer = world.answerHc;
  let isBroken = true;
  world.answerHc = (args) => (args[0] === "read" && isBroken ? { code: 1, stderr: "no answer" } : answer(args));
  await pass(60);
  assert.deepEqual([did("kill"), world.notified.map(({ body }) => body)], [0, ["no answer"]]);
  isBroken = false;
  await pass(60);
  assert.equal(did("kill"), 1);
  isBroken = true;
  Object.assign(world, { addresses: { writer: "t8" }, shared: { ...world.shared, "bots.silent": {} } });
  await pass(60);
  assert.equal(world.notified.length, 2);
});

test("a command in the background keeps the bot open", async () => {
  mkdirSync(project(), { recursive: true });
  writeFileSync(`${project()}/s.jsonl`, `${JSON.stringify(background())}\n`);
  assert.equal(await runsInBackground(readBot("writer"), realNow() - 60000), true);
  await pass(60);
  assert.equal(did("kill"), 0);
});

test("a bot that another part of the app holds is not restarted until it is free", async () => {
  world.shared["bots.held"] = { writer: { id: "other", until: realNow() + 600000 } };
  await pass(60);
  assert.equal(did("kill"), 0);
  world.shared["bots.held"] = {};
  await pass(20);
  assert.equal(did("kill"), 1);
});

test("an app that reloads after the terminal closed opens the bot again, once", async () => {
  next = "idle";
  let saved;
  const answer = world.answerHc;
  world.answerHc = (args) => {
    if (args[0] === "run") saved ??= structuredClone(world.shared);
    return answer(args);
  };
  while (!did("run")) await pass(1);
  assert.equal(did("run"), 1);
  Object.assign(world.shared, { "bots.silent": saved["bots.silent"], "bots.closings": saved["bots.closings"], "bots.held": {} });
  world.bots.writer = "offline";
  labels = [];
  starts = new SilentStarts();
  cut = new CutRestarts();
  await pass(20);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status], [1, 2, "idle"]);
  world.bots.writer = "offline";
  await pass(20);
  assert.equal(did("run"), 2);
});

test("an app that reloads after the new terminal opened keeps that terminal", async () => {
  Object.assign(world, { bots: { writer: "offline" }, shared: { ...world.shared, "bots.silent": { writer: { address: "t1", restarted: true } }, "bots.closings": { writer: { id: "1", address: "t1", label: "herdr-bots.start=1", time: Date.now(), place: "", birth: null } } } });
  const answer = world.answerHc;
  world.answerHc = (args) => (args[0] === "ls" ? { stdout: JSON.stringify({ terminals: [{ state: "live", name: "writer", cwd: readBot("writer").folder, address: "t2" }] }) } : answer(args));
  await pass(20);
  assert.equal(did("run"), 0);
});

test("an agent that closes right after starting is noticed, because the first state doesn't end the wait", async () => {
  const answer = world.answerHc;
  let said;
  let hasExited = false;
  world.answerHc = (args) => {
    const [name] = args;
    if (name === "run") {
      const program = args.slice(args.lastIndexOf("-c"), args.lastIndexOf("--") + 1);
      said = execFileSync("sh", [...program, "echo", "Invalid API key"], { encoding: "utf8" });
      return { stdout: JSON.stringify({ address: "t2" }) };
    }
    if (name === "wait") hasExited = !/7501;state=(?!working)/.test(said);
    if (name === "get") return { stdout: JSON.stringify({ exit_code: hasExited ? 1 : null }) };
    if (name === "read") return { stdout: JSON.stringify({ text: said.split("\\").at(-1) }) };
    return answer(args);
  };
  assert.equal(await problemWithStart(readBot("writer")), "It closed right after starting: Invalid API key");
});

test("a terminal that couldn't be closed is not opened again when the user closes it", async () => {
  const answer = world.answerHc;
  world.answerHc = (args) => {
    if (args[0] !== "kill") return answer(args);
    screen = () => `${edge}\n❯ half a message\n${edge}`;
    return { code: 1, stderr: "not allowed" };
  };
  await pass(40);
  assert.deepEqual([did("kill"), world.notified.map(({ body }) => body)], [1, ["not allowed"]]);
  world.bots.writer = "offline";
  await pass(10);
  assert.equal(did("run"), 0);
});

test("a terminal that can't be closed is tried once", async () => {
  const answer = world.answerHc;
  world.answerHc = (args) => (args[0] === "kill" ? { code: 1, stderr: "not allowed" } : answer(args));
  await pass(60);
  assert.deepEqual([did("kill"), did("run"), isSilent(readBot("writer"))], [1, 0, true]);
});

test("the closed terminal that is still listed doesn't count as the new one", async () => {
  const answer = world.answerHc;
  next = "idle";
  world.answerHc = (args) => (args[0] === "ls" && !did("run") ? { stdout: JSON.stringify({ terminals: [{ state: "live", name: "writer", cwd: readBot("writer").folder, address: "t1" }] }) } : answer(args));
  await pass(40);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status], [1, 1, "idle"]);
});

const reloadDuring = async (name, change = () => {}) => {
  let saved;
  const answer = world.answerHc;
  world.answerHc = (args) => {
    if (args[0] === name) saved ??= structuredClone(world.shared);
    return answer(args);
  };
  while (!did(name)) await pass(1);
  world.answerHc = answer;
  Object.assign(world.shared, { "bots.silent": saved["bots.silent"], "bots.closings": saved["bots.closings"], "bots.held": {} });
  change();
  starts = new SilentStarts();
  cut = new CutRestarts();
};

test("a terminal that opened while the app reloaded is not opened again when the user closes it", async () => {
  await reloadDuring("run");
  assert.equal(readBot("writer").address, "t2");
  screen = () => `${edge}\n  Do you trust this folder?\n  ❯ Yes\n    No`;
  await pass(2);
  world.bots.writer = "offline";
  await pass(60);
  assert.equal(did("run"), 1);
});

test("a terminal that opened and was closed while the app reloaded is not opened again", async () => {
  await reloadDuring("run");
  world.bots.writer = "offline";
  await pass(10);
  assert.equal(did("run"), 1);
});

test("a bot that the user started while the app finished a restart is not opened again when the user closes it", async () => {
  await reloadDuring("run", () => Object.assign(world, { addresses: { writer: "t50" }, bots: { writer: "starting" }, hc: [] }));
  labels = [];
  world.shared["bots.held"] = { writer: { id: "start", until: Date.now() + 1500 } };
  await pass(2);
  world.bots.writer = "offline";
  await pass(12);
  assert.equal(did("run"), 0);
});

test("a second silent start with text in the box isn't solved by a restart", async () => {
  await pass(16);
  assert.equal(did("run"), 1);
  screen = () => `${edge}\n❯ my text\n${edge}\n  auto mode on`;
  await pass(20);
  assert.equal(mayStillRestart(readBot("writer")), false);
});

const backTo = (status) => {
  labels = [];
  Object.assign(world, { addresses: { writer: "t1" }, bots: { writer: status }, hc: [] });
};

test("a reload before the app marks the terminal: the bot that the user closes in the next second stays closed", async () => {
  next = "idle";
  await reloadDuring("label", () => {
    marks = {};
    backTo("offline");
  });
  await pass(30);
  assert.deepEqual([did("run"), world.shared["bots.closings"]], [0, {}]);
});

test("a reload while the terminal closes opens the bot when it closed", async () => {
  next = "idle";
  await reloadDuring("kill", () => backTo("starting"));
  await pass(2);
  assert.equal(did("run"), 0);
  world.bots.writer = "offline";
  closedAt = Date.now();
  await pass(10);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status, world.shared["bots.closings"]], [0, 1, "idle", {}]);
});

test("the bot opens also when the app comes back much later", async () => {
  next = "idle";
  await reloadDuring("run", () => backTo("offline"));
  ahead += 3600000;
  await pass(60);
  assert.deepEqual([did("run"), readBot("writer").status, world.notified], [1, "idle", []]);
});

test("a close that never reached the terminal leaves no mark, and the user can close the bot", async () => {
  await reloadDuring("kill", () => {
    screen = () => `${edge}\n❯ my text\n${edge}\n  auto mode on`;
    backTo("starting");
  });
  await pass(10);
  assert.deepEqual([did("kill"), marks.t1, world.shared["bots.closings"]], [0, {}, {}]);
  world.bots.writer = "offline";
  await pass(30);
  assert.equal(did("run"), 0);
});

test("a terminal that still lives after a reload can be restarted once", async () => {
  await reloadDuring("kill", () => Object.assign(world, { addresses: { writer: "t1" }, bots: { writer: "starting" }, hc: [] }));
  labels = [];
  next = "idle";
  await pass(40);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status], [1, 1, "idle"]);
});

test("another problem with the same bot gives another notice", async () => {
  const answer = world.answerHc;
  let problem = "no answer";
  world.answerHc = (args) => (args[0] === "read" ? { code: 1, stderr: problem } : answer(args));
  await pass(40);
  problem = "no space left";
  await pass(40);
  assert.deepEqual(world.notified.map(({ body }) => body), ["no answer", "no space left"]);
});

test("a silent bot may still be solved by the restart until the second silent start", async () => {
  await pass(11);
  assert.deepEqual([readBot("writer").status, mayStillRestart(readBot("writer"))], ["blocked", true]);
  await pass(60);
  assert.deepEqual([did("run"), mayStillRestart(readBot("writer"))], [1, false]);
});

for (const [what, before] of [["from the start", 0], ["typed after the first look", 1]]) {
  test(`a silent bot with text not sent, ${what}, isn't held back from the alerts after two looks`, async () => {
    const withText = () => `${edge}\n❯ my text\n${edge}\n  auto mode on`;
    if (!before) screen = withText;
    while (before && !world.shared["bots.silent"]?.writer) await pass(1);
    screen = withText;
    await pass(30);
    assert.deepEqual([readBot("writer").status, mayStillRestart(readBot("writer")), did("kill")], ["blocked", false, 0]);
    screen = () => empty;
    await pass(20);
    assert.equal(did("kill"), 1);
  });
}

test("text typed in a silent bot keeps the reason in the conversation", async () => {
  await pass(120);
  screen = () => `${edge}\n❯ my text\n${edge}\n  auto mode on`;
  await pass(12);
  assert.equal(isSilent(readBot("writer")), true);
});

test("a bot that tells its state while the app closes it is opened again", async () => {
  next = "idle";
  const answer = world.answerHc;
  world.answerHc = (args) => {
    if (args[0] === "kill") world.shared["bots.silent"] = {};
    return answer(args);
  };
  await pass(20);
  assert.deepEqual([did("kill"), did("run"), readBot("writer").status, world.notified], [1, 1, "idle", []]);
});

test("two bots that restart at the same time have different labels", async () => {
  await reloadDuring("run", () => Object.assign(world, { bots: { writer: "offline" }, hc: [] }));
  labels = labels.map((label) => `${label}7`);
  await pass(10);
  assert.equal(did("run"), 1);
});

test("a question that stays on the screen of a new terminal is not solved by a restart", async () => {
  screen = () => `${edge}\n  Do you trust this folder?\n  ❯ Yes\n    No`;
  await pass(10);
  assert.equal(mayStillRestart(readBot("writer")), true);
  await pass(10);
  assert.deepEqual([mayStillRestart(readBot("writer")), isSilent(readBot("writer"))], [false, false]);
});

for (const agent of ["devin", "droid"]) {
  test(`${agent} opens without a first state, because nothing shows that it tells its own`, async () => {
    world.knownAgents = [{ key: agent, installed: true, run: [agent] }];
    await query`insert or replace into bots (name, agent) values ('writer', ${agent})`;
    await openTerminal(readBot("writer"));
    const opened = world.hc.findLast(([command]) => command === "run");
    assert.equal(opened[opened.indexOf("--") + 1], agent);
    assert.equal(opened.join(" ").includes("7501"), false);
  });
}
