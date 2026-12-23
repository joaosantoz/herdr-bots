import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { cleanUp, cx, prepare } from "./support/command.mjs";
import { keepConversation } from "./support/conversations.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { actionsFor, noteFor } = await import(base + "board.js");
const { RoomCourier } = await import(base + "courier.js");
const { draftIn, watch } = await import(base + "draft.js");
const { deliverHandoff } = await import(base + "handoff.js");
const { roomFor } = await import(base + "phone-views.js");
const { createRoom, postMessage, readDeliveries } = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");
const { readBot } = await import(base + "team.js");

const realNow = Date.now;
const edge = `\x1b[0m\x1b[38;2;136;136;136m${"─".repeat(60)}\x1b[0m`;
const painted = (prompt) => ({ stdout: ["Hello", edge, `❯ ${prompt}`, edge, "  auto mode on"].join("\n") });
const folder = () => `${world.home}/.claude/projects/${`${world.home}/botz/writer`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (type, text) => appendFileSync(`${folder()}/s.jsonl`, `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`);
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const firstLines = () => sent().map((text) => text.split("\n")[0]);
const waiting = "Waiting: text not sent in the terminal of writer";
let courier;
let ahead;
let looks;

async function advance(seconds = 0) {
  ahead += seconds * 1000;
  await courier.advance();
}

const type = (text) => {
  world.paint = () => {
    looks += 1;
    return painted(text);
  };
};

async function answer(text) {
  write("assistant", text);
  world.bots.writer = "idle";
  await advance();
}

const noteOfCard = async () => noteFor((await tasks.readTasks())[0], readBot("writer"));

beforeEach(async () => {
  await prepare();
  mkdirSync(folder(), { recursive: true });
  ahead = 0;
  looks = 0;
  Date.now = () => realNow() + ahead;
  Object.assign(world, {
    bots: { writer: "idle", planner: "idle" },
    onHc: (args) => {
      if (args[0] !== "send") return;
      world.bots.writer = "working";
      write("user", args.at(-1));
    },
  });
  await keepConversation();
  courier = new RoomCourier();
  courier.init(cx);
});

afterEach(() => {
  Date.now = realNow;
  Object.assign(world, { paint: null, onHc: null, addresses: null });
  cleanUp();
});

test("a room message waits for the text in the terminal, says why, and goes once when the text is gone", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Still there?", 0, ["writer"]);
  await advance();
  await advance(70);
  await advance();
  assert.deepEqual([sent(), (await readDeliveries("team"))[0].state], [[], "waiting"]);
  assert.deepEqual(roomFor([], await readDeliveries("team"), []).activity, [{ text: "writer · Waiting: text not sent in its terminal", alert: false }]);
  await advance();
  assert.deepEqual(courier.waitingBots, []);
  type("");
  await advance(6);
  await answer("Yes");
  await advance(6);
  assert.deepEqual([firstLines(), await readDeliveries("team")], [["[room team #1]"], []]);
});

test("a card waits for the text in the terminal, says why and opens it", async () => {
  type("half a text");
  await tasks.createTask({ title: "Count", details: "", bot: "writer" });
  await tasks.startTask(1, "todo");
  await advance();
  const [task] = await tasks.readTasks();
  assert.deepEqual([sent(), task.run_state, await noteOfCard()], [[], "waiting", waiting]);
  const [open] = actionsFor(task, readBot("writer"));
  assert.equal(open.label, "Open terminal");
  open.press();
  assert.equal(world.shared["bots.selected"], "writer");
  type("");
  await advance(6);
  assert.deepEqual(firstLines(), ["[task #1] Count"]);
});

test("the queue of a bot goes on in order when the text is gone", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "First", 0, ["writer"]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await tasks.createTask({ title: "Count", details: "", bot: "writer" });
  await tasks.startTask(1, "todo");
  await advance();
  type("");
  await advance(6);
  await answer("Yes");
  await advance(6);
  assert.deepEqual(firstLines(), ["[room team #1]", "[task #1] Count"]);
});

test("the reminder of a missing result waits for the text too", async () => {
  await tasks.createTask({ title: "Count", details: "", bot: "writer" });
  await tasks.startTask(1, "todo");
  await advance();
  type("half a text");
  await answer("I counted them.");
  await advance(30);
  await advance(30);
  assert.deepEqual([sent().length, (await tasks.readTasks())[0].run_state, await noteOfCard()], [1, "sent", waiting]);
  looks = 0;
  for (let second = 0; second < 4; second += 1) await advance(1);
  assert.equal(looks, 0);
  type("");
  await advance(6);
  assert.equal(sent().length, 2);
});

test("the messages for a new agent wait for the text too", async () => {
  write("user", "Hello");
  world.shared["bots.handoffs"] = { writer: { previous: "devin", fresh: true } };
  type("half a text");
  await deliverHandoff(readBot("writer"));
  assert.deepEqual([sent(), Object.keys(world.shared["bots.handoffs"])], [[], ["writer"]]);
  type("");
  ahead += 6000;
  await deliverHandoff(readBot("writer"));
  assert.deepEqual([sent().length, world.shared["bots.handoffs"]], [1, {}]);
});

test("the terminal is read every 5 seconds while it has text, not each second", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  for (let second = 0; second < 11; second += 1) await advance(1);
  assert.ok(looks >= 2 && looks <= 3, String(looks));
});

for (const [failures, result] of [[2, []], [3, ["[room team #1]"]]]) {
  test(`a screen that can't be read ${failures} times ${result.length ? "sends the message" : "and then shows text holds it"}`, async () => {
    world.paint = () => {
      looks += 1;
      return looks <= failures ? { stdout: "" } : painted("half a text");
    };
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    await advance();
    assert.deepEqual([looks, firstLines()], [3, result]);
  });
}

test("after the app saw text, failed readings never send the message, and a new terminal starts over", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  await advance();
  world.paint = () => ({ code: 1 });
  for (let look = 0; look < 15; look += 1) await advance(6);
  assert.deepEqual([sent(), roomFor([], await readDeliveries("team"), []).activity[0].text], [[], "writer · Waiting: text not sent in its terminal"]);
  world.addresses = { writer: "t9" };
  await advance(6);
  assert.deepEqual(firstLines(), ["[room team #1]"]);
});

test("a message in the queue of Claude Code is not text that was not sent", () => {
  const gray = "\x1b[0m\x1b[38;2;168;168;168m";
  const queue = `${gray}\x1b[48;2;50;50;50m❯ Second question\x1b[0m\n${gray}  ⎿  Queued · ctrl+enter to send now\x1b[0m\n\n✽ Razzle-dazzling… ${gray}(25s)\x1b[0m\n`;
  const screen = (prompt) => `${queue}\n${edge}\n${gray}❯ \x1b[0m${prompt}\n${edge}\n  ⏵⏵ auto mode on`;
  assert.equal(draftIn(screen("\x1b[7mP\x1b[0m\x1b[2mress up to edit queued messages\x1b[0m")), "");
  assert.equal(draftIn(screen("half\x1b[7m \x1b[0m")), "half");
});

test("the reading ends when the box arrives, also in two parts, and doesn't wait for the program", () => {
  const program = `${world.home}/screen.sh`;
  writeFileSync(program, `printf 'Hello\\n${"─".repeat(20)}\\n'; sleep 0.2; printf '> half\\n${"─".repeat(20)}\\n'; exec sleep 20`);
  const start = realNow();
  const screen = execFileSync("perl", ["-e", watch, "sh", program], { encoding: "utf8" });
  assert.match(screen, /> half\n─{20}/);
  assert.ok(realNow() - start < 5000);
});
