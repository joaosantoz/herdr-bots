import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
import { keepConversation } from "./support/conversations.mjs";
const { listed, marked, shown, started } = await import("./support/hc-shapes.mjs");
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { AgentChanges } = await import(base + "agent-changes.js");
const { AgentDialog } = await import(base + "agent.js");
const { RoomCourier } = await import(base + "courier.js");
const { hold, release } = await import(base + "bot-lock.js");
const { query } = await import(base + "database.js");
const { changeBot } = await import(base + "handoff.js");
const { ModelHistory } = await import(base + "model-history.js");
const { readBot, selectRoom, startBot } = await import(base + "team.js");
const { createRoom, postMessage } = await import(base + "rooms.js");
const { RoomChat } = await import(base + "room.js");
const { roomWaitOf, waitOf, waitsForUser, wayToContinue } = await import(base + "waits.js");

const realNow = Date.now;
const inside = ["--process-model", "in-process"];
const program = () => `${world.home}/bin/devin`;
const folder = () => `${world.home}/botz/writer`;
let ahead = 0;
let courier;
let machine;

function install(answer) {
  mkdirSync(`${world.home}/bin`, { recursive: true });
  writeFileSync(program(), `#!/bin/sh\n${answer}\n`);
  chmodSync(program(), 0o755);
  ahead += 11000;
}

const version = (number) => install(`echo "devin ${number}"`);
const isInside = (argv) => argv.includes("in-process");
const live = () => machine.terminals.find(({ state }) => state === "live");
const working = () => machine.sessions.filter(({ isWorking }) => isWorking).length;

function open(argv) {
  const address = `t${machine.terminals.length + 1}`;
  machine.terminals.push({ address, name: "writer", cwd: folder(), state: "live", argv, created_ms: Date.now() });
  machine.sessions.push({ address, argv, isWorking: true });
  world.addresses.writer = address;
  world.bots.writer = "idle";
  return address;
}

function close(address) {
  const terminal = machine.terminals.find((candidate) => candidate.address === address);
  Object.assign(terminal, { state: "finished", finished_ms: Date.now() });
  const session = machine.sessions.find((candidate) => candidate.address === address);
  session.isWorking = machine.hasBackground && !isInside(session.argv);
  world.bots.writer = "offline";
  return {};
}

const programs = {
  label(args) {
    const [address, label] = args.slice(-2);
    machine.terminals = machine.terminals.map((terminal) => (terminal.address === address ? marked(terminal, label.split("=")) : terminal));
    return {};
  },
  ls: (args) => ({ stdout: JSON.stringify({ terminals: machine.terminals.filter(({ state }) => !args.includes("--label") && (args.includes("--all") || state === "live")).map(listed) }) }),
  get(args) {
    const terminal = machine.terminals.find(({ address }) => address === args.at(-1));
    return terminal ? { stdout: JSON.stringify(shown(terminal)) } : { code: 3, stdout: "", stderr: "not_found" };
  },
  kill: (args) => close(args.at(-1)),
  run: (args) => ({ stdout: JSON.stringify(started(open(args.slice(args.indexOf("--") + 1)))) }),
};

const request = () => query`insert into model_changes (bot, agent, author_kind, author, reason, model, effort, label, state, terminal) values ('writer', 'devin', 'bot', 'planner', 'It is faster', 'swe', 'swe-high', 'SWE High', 'waiting', '')`;
const change = async () => (await query`select state, problem from model_changes`)[0];

async function advance(seconds = 0) {
  ahead += seconds * 1000;
  await courier.advance();
  await settle();
}

async function rest() {
  await advance();
  await advance(6);
}

beforeEach(async () => {
  await prepare();
  ahead += 60000;
  Date.now = () => realNow() + ahead;
  machine = { hasBackground: true, terminals: [], sessions: [] };
  Object.assign(world, { addresses: {}, bots: { writer: "idle" }, answerHc: (args) => programs[args[0]]?.(args) });
  world.knownAgents = [{ key: "devin", installed: true, run: [program()] }, { key: "claude", installed: true, run: ["claude"] }];
  world.shared["bots.agents"] = { ...world.shared["bots.agents"], writer: "devin" };
  await query`insert or replace into bots (name, agent) values ('writer', 'devin')`;
  await keepConversation();
  version("3000.18.2");
  courier = new RoomCourier();
  courier.init(cx);
});

afterEach(() => {
  Date.now = realNow;
  Object.assign(world, { addresses: null, answerHc: null, knownAgents: null });
  cleanUp();
});

test("Devin opens inside its terminal only when its version has the background process", async () => {
  for (const [number, options] of [["3000.13.3", []], ["3000.13.4", inside], ["3001.0.0", inside], ["2999.99.99", []]]) {
    version(number);
    world.bots.writer = "offline";
    machine.terminals = [];
    await startBot(readBot("writer"));
    assert.deepEqual(live().argv.slice(1, 3), options, number);
  }
});

test("a change of model leaves only one Devin working", async () => {
  open([program(), ...inside]);
  await request();
  await rest();
  assert.deepEqual([(await change()).state, working()], ["applied", 1]);
  assert.ok(isInside(live().argv));
});

test("a Devin opened without the option isn't restarted alone: the change says why, and goes on when the user asks", async () => {
  const address = open([program()]);
  await request();
  await rest();
  await advance(6);
  assert.deepEqual([(await change()).state, live().address], ["waiting", address]);
  assert.match(waitOf("writer"), /^Waiting: The Devin of writer may go on working after its terminal closes/);
  const history = new ModelHistory();
  const row = history.waiting({ ...(await query`select * from model_changes`)[0] }, readBot("writer"));
  assert.match(texts(row).join(" "), /two would work at the same time/);
  press(row, "continue-anyway", cx);
  await advance(6);
  assert.equal((await change()).state, "applied");
  assert.ok(isInside(live().argv));
});

test("the button doesn't count for another terminal of the same bot", async () => {
  open([program()]);
  await request();
  await rest();
  wayToContinue("writer").press();
  close(live().address);
  open([program()]);
  await rest();
  assert.equal((await change()).state, "waiting");
});

test("a room that waits behind the change says why and has the button, and the Mac tells it once", async () => {
  open([program()]);
  await request();
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hello", 0, ["writer"]);
  await rest();
  await advance(6);
  assert.equal(world.notified.filter(({ title }) => title === "writer waits for you to restart it").length, 1);
  assert.deepEqual([waitsForUser("writer"), roomWaitOf("writer")], [true, "Waiting: its Devin may go on working after a restart"]);
  selectRoom("team");
  const [{ draw }] = new RoomChat().pendingNotices([readBot("writer")], []);
  const drawn = draw();
  assert.ok(find(drawn, "terminal-writer"));
  press(drawn, "continue-writer", cx);
  await advance(6);
  assert.equal((await change()).state, "applied");
});

test("the button counts only for the change that asked", async () => {
  open([program()]);
  await request();
  await rest();
  wayToContinue("writer").press();
  await query`delete from model_changes`;
  await advance();
  await request();
  await rest();
  assert.deepEqual([(await change()).state, machine.terminals.length], ["waiting", 1]);
});

test("a Devin that is off and becomes another agent is told about", async () => {
  close(open([program()]));
  await changeBot(readBot("writer"), "claude", {});
  assert.ok(world.notified.some(({ title }) => title === "An earlier Devin of writer may still be working"));
});

test("without the version, a start opens Devin and tells that it may go on working", async () => {
  install("exit 1");
  world.bots.writer = "offline";
  await startBot(readBot("writer"));
  assert.equal(isInside(live().argv), false);
  assert.ok(world.notified.some(({ body }) => body.startsWith("Couldn't read the version of Devin")));
});

test("without the version, a Devin opened without the option fails with that reason, and offers no button", async () => {
  open([program()]);
  install("exit 1");
  await request();
  await rest();
  assert.equal(wayToContinue("writer"), null);
  assert.match((await change()).problem, /Couldn't read the version of Devin/);
  assert.equal(machine.terminals.length, 1);
});

test("the button counts for 10 minutes", async () => {
  open([program()]);
  await request();
  await rest();
  wayToContinue("writer").press();
  world.bots.writer = "working";
  await advance(601);
  world.bots.writer = "idle";
  await rest();
  assert.equal((await change()).state, "waiting");
});

test("a Devin without the background process restarts as before", async () => {
  version("3000.13.3");
  machine.hasBackground = false;
  open([program()]);
  await request();
  await rest();
  assert.deepEqual([(await change()).state, working()], ["applied", 1]);
});

test("without the version, the app closes nothing and says why", async () => {
  const address = open([program(), ...inside]);
  install("echo no number here");
  await request();
  await rest();
  const { state, problem } = await change();
  assert.deepEqual([state, live().address], ["failed", address]);
  assert.match(problem, /Couldn't read the version of Devin/);
  await assert.rejects(changeBot(readBot("writer"), "devin", { model: "swe", effort: "swe-high", label: "SWE High" }), /Couldn't read the version of Devin/);
  assert.equal(live().address, address);
});

test("the version is read again when the program changes", async () => {
  open([program()]);
  await request();
  await rest();
  assert.equal((await change()).state, "waiting");
  version("3000.13.3");
  await advance(6);
  assert.equal((await change()).state, "applied");
});

test("another agent isn't opened while the earlier Devin may go on working, until the user asks again", async () => {
  const address = open([program()]);
  await assert.rejects(changeBot(readBot("writer"), "claude", {}), /two would work at the same time/);
  assert.deepEqual([live().address, readBot("writer").agent, world.hc.some(([name]) => name === "interrupt")], [address, "devin", false]);
  await changeBot(readBot("writer"), "claude", {}, true);
  assert.equal(readBot("writer").agent, "claude");
  assert.notEqual(live().address, address);
});

test("the window of the agent asks again before it changes a Devin that may go on working", async () => {
  const address = open([program()]);
  world.props = { botsRoot: "~/botz", bot: "writer", overlay: "o" };
  const dialog = new AgentDialog();
  dialog.init(cx);
  await settle();
  Object.assign(dialog, { agent: "claude", agents: world.knownAgents, models: [], error: null });
  dialog.choice = { model: "opus", effort: "", label: "Opus" };
  const changes = new AgentChanges();
  const save = async () => {
    press(dialog.render(cx), "save-agent", cx);
    for (let turn = 0; dialog.changing && turn < 100; turn += 1) {
      changes.follow(cx);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  };
  await save();
  assert.equal(live().address, address);
  assert.ok(texts(find(dialog.render(cx), "save-agent")).includes("Change anyway"));
  await save();
  assert.notEqual(live().address, address);
});

test("a start tells about an earlier Devin that may still be working", async () => {
  close(open([program()]));
  await startBot(readBot("writer"));
  assert.ok(world.notified.some(({ title }) => title === "An earlier Devin of writer may still be working"));
  world.notified = [];
  close(live().address);
  await startBot(readBot("writer"));
  assert.deepEqual(world.notified.filter(({ title }) => title.startsWith("An earlier Devin")), []);
});

test("a version that is read only after the decision doesn't close a Devin that may go on working", async () => {
  const address = open([program()]);
  const count = `${world.home}/bin/count`;
  install(`[ "$1" = version ] || exit 1\n[ -e "${count}" ] && echo "devin 3000.18.2" || { touch "${count}"; exit 1; }`);
  await query`insert into bot_permissions (bot, permission) values ('planner', 'models')`;
  await request();
  await advance();
  const list = programs.ls;
  programs.ls = (args) => {
    if (existsSync(count)) ahead += 11000;
    return list(args);
  };
  try {
    await advance(6);
  } finally {
    programs.ls = list;
  }
  assert.deepEqual([live().address, machine.terminals.length, (await change()).state], [address, 1, "waiting"]);
  await advance(6);
  assert.equal(wayToContinue("writer").label, "Restart anyway");
});

test("the button of a change of model doesn't allow a change of agent", async () => {
  const address = open([program()]);
  await request();
  await rest();
  wayToContinue("writer").press();
  await assert.rejects(changeBot(readBot("writer"), "claude", {}), /two would work at the same time/);
  assert.deepEqual([live().address, readBot("writer").agent], [address, "devin"]);
  await advance(6);
  assert.equal((await change()).state, "applied");
});

test("the button is forgotten after 10 minutes also when the change couldn't even be looked at", async () => {
  for (const [seconds, state] of [[590, "applied"], [601, "waiting"]]) {
    await query`delete from model_changes`;
    if (live()) close(live().address);
    open([program()]);
    await request();
    await rest();
    wayToContinue("writer").press();
    const turn = hold("writer");
    ahead += seconds * 1000;
    release(turn);
    await rest();
    assert.equal((await change()).state, state, `${seconds}`);
  }
});

test("a message of another bot goes out while the change waits for the user", async () => {
  open([program()]);
  await request();
  await rest();
  await query`insert into bot_messages (sender, receiver, text) values ('planner', 'writer', 'Hello')`;
  courier.messages.follow(cx);
  await settle();
  assert.equal((await change()).state, "waiting");
  assert.equal(world.hc.filter(([name, ...args]) => name === "send" && args.at(-1).includes("Hello")).length, 1);
});

test("a start looks only at the latest terminals of the bot, and at the newest of them", async () => {
  for (let count = 0; count < 300; count += 1) close(open(["claude"]));
  close(open([program()]));
  world.hc = [];
  await startBot(readBot("writer"));
  assert.ok(world.notified.some(({ title }) => title === "An earlier Devin of writer may still be working"));
  const opening = world.hc.slice(0, world.hc.findIndex(([name]) => name === "run"));
  assert.ok(opening.filter(([name]) => name === "get").length <= 3);
});

for (const [what, broken] of [["fails", { code: 1, stdout: "", stderr: "no core" }], ["answers something else", { stdout: "<html>" }]]) {
  test(`when Herdr ${what}, the app says that it couldn't check, and shows no raw error`, async () => {
    const address = open([program()]);
    const answer = programs.get;
    programs.get = (args) => (world.hc.some(([name]) => name === "run") ? answer(args) : broken);
    try {
      await assert.rejects(changeBot(readBot("writer"), "claude", {}), /^Error: The Devin of writer may go on working after its terminal closes/);
      assert.equal(live().address, address);
      close(address);
      await startBot(readBot("writer"));
    } finally {
      programs.get = answer;
    }
    assert.ok(world.notified.some(({ title }) => title === "Couldn't check if an earlier Devin of writer is still working"));
  });
}

test("a version is read with a v before it, and two different numbers are not guessed", async () => {
  for (const [text, options, isKnown] of [["v3000.18.2", inside, true], ["Devin CLI 3000.14.30821 (stable)", inside, true], ["update from 3000.10.21\n3000.18.2", [], false], ["devin 3000.18.2 3000.18.2", inside, true]]) {
    install(`printf '%s\\n' '${text}'`);
    world.bots.writer = "offline";
    world.notified = [];
    machine.terminals = [];
    await startBot(readBot("writer"));
    assert.deepEqual([live().argv.slice(1, 3), !world.notified.some(({ body }) => body.startsWith("Couldn't read the version"))], [options, isKnown], text);
  }
});
