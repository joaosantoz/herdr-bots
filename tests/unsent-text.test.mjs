import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cleanUp, cx, prepare } from "./support/command.mjs";
import { keepConversation } from "./support/conversations.mjs";
const { world } = await import("herdr");
const base = "../mods/bots/";
const { actionsFor, noteFor } = await import(base + "board.js");
const { RoomCourier } = await import(base + "courier.js");
const { BotsChat } = await import(base + "chat.js");
const { draftIn, watch } = await import(base + "draft.js");
const { deliverHandoff } = await import(base + "handoff.js");
const { roomFor } = await import(base + "phone-views.js");
const { createRoom, postMessage, readDeliveries, stopRoom } = await import(base + "rooms.js");
const tasks = await import(base + "tasks.js");
const { SafeRestart } = await import(base + "safe-restart.js");
const { canSendTo, continueAnyway, isClear, isRestartAllowed } = await import(base + "unsent-text.js");
const { interruptBot, readBot, selectRoom } = await import(base + "team.js");
const { requestStatus } = await import(base + "requests.js");
const { unreadTerminals } = await import(base + "unsent-text.js");
const { wayToContinue } = await import(base + "waits.js");
const { RoomChat } = await import(base + "room.js");
const { press, texts } = await import("gpui-kit");

const realNow = Date.now;
const started = realNow() - 60000;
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
  const begin = realNow();
  Date.now = () => begin + ahead;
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

test("the room offers to open the terminal that has the text", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  await advance();
  const room = new RoomChat();
  const spawned = [];
  const view = { ...cx, notify() {}, spawn: (work) => spawned.push(work(view)) };
  room.init(view);
  selectRoom("team");
  room.render(view);
  await Promise.all(spawned);
  const shown = room.render(view);
  assert.match(texts(shown).join(" "), /writer has text not sent in its terminal.*Open terminal/);
  press(shown, "terminal-writer", view);
  assert.equal(world.shared["bots.selected"], "writer");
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

const begins = {
  card: async () => {
    await tasks.createTask({ title: "Count", details: "", bot: "writer" });
    await tasks.startTask(1, "todo");
    return () => tasks.stopTask(1);
  },
  room: async () => {
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    return () => stopRoom("team");
  },
};

for (const [place, begin] of Object.entries(begins)) {
  for (const [text, erases] of [["half a text", false], ["", true]]) {
    test(`stopping a ${place} before the first answer, with ${text ? "text in the terminal, erases nothing" : "an empty terminal, erases what came back"}`, async () => {
      const stop = await begin();
      await advance();
      type(text);
      await stop();
      await advance();
      await advance(20);
      const names = world.hc.map(([name]) => name);
      assert.deepEqual([names.includes("interrupt"), names.includes("keys")], [true, erases]);
    });
  }
}

for (const agent of ["devin", "droid"]) {
  const stopAfter = async (item) => {
    Object.assign(world, { hc: [], notified: [] });
    await interruptBot({ ...readBot("writer"), agent }, () => item);
    return world.hc.map(([name]) => name);
  };

  test(`stopping ${agent} before the first answer erases nothing in its terminal, and says that the message may be there`, async () => {
    for (const kind of ["mine", "pending"]) {
      assert.deepEqual(await stopAfter({ kind, text: "stop" }), ["interrupt"]);
      assert.deepEqual(world.notified.map(({ title }) => title), ["Look at the terminal of writer"]);
      assert.match(world.notified[0].body, /erased nothing/);
    }
  });

  test(`stopping ${agent} after it began to answer says nothing`, async () => {
    assert.deepEqual(await stopAfter({ kind: "reply", text: "Half" }), ["interrupt"]);
    assert.deepEqual(world.notified, []);
  });
}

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
  const now = realNow();
  Date.now = () => now + ahead;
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

test("the messages for a new agent carry no keys to the terminal", async () => {
  write("user", "Olá\tção\nline two\x1b[20\x1b[201~1~\x1b[Z\x03\x9b1~ end");
  world.shared["bots.handoffs"] = { writer: { previous: "devin", fresh: true } };
  await deliverHandoff(readBot("writer"));
  assert.equal(sent().length, 1);
  assert.ok(sent()[0].includes("Olá\tção\nline two[20[201~1~[Z1~ end"));
  assert.doesNotMatch(sent()[0], /[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
});

test("the terminal is read every 5 seconds while it has text, not each second", async () => {
  type("half a text");
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  for (let second = 0; second < 11; second += 1) await advance(1);
  assert.ok(looks >= 2 && looks <= 3, String(looks));
});

const unreadable = {
  "an empty screen": { code: 1 },
  "an error": { code: 1, stderr: "timed out" },
  "a screen cut before the end of the box": { stdout: ["Hello", edge, "❯ half a te"].join("\n") },
  "a screen without the box": { stdout: "Hello" },
};

for (const [what, screen] of Object.entries(unreadable)) {
  test(`after the app saw text, ${what} never sends the message, and a new terminal starts over`, async () => {
    type("half a text");
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    await advance();
    world.paint = () => screen;
    for (let look = 0; look < 15; look += 1) await advance(6);
    assert.deepEqual([sent(), roomFor([], await readDeliveries("team"), []).activity[0].text], [[], "writer · Waiting: text not sent in its terminal"]);
    assert.equal(wayToContinue("writer"), null);
    world.addresses = { writer: "t9" };
    type("");
    await advance(6);
    assert.deepEqual(firstLines(), ["[room team #1]"]);
  });

  test(`text seen before a restart also holds the messages after ${what}`, async () => {
    type("half a text");
    assert.equal(await isClear(readBot("writer"), "restart"), false);
    world.paint = () => screen;
    ahead += 6000;
    assert.deepEqual([await isClear(readBot("writer"), "restart"), await canSendTo(readBot("writer"))], [false, false]);
    continueAnyway("writer", "restart");
    ahead += 6000;
    assert.equal(await canSendTo(readBot("writer")), false);
  });

  test(`${what} holds a room message, says why from the second reading, and Continue anyway sends it once`, async () => {
    world.paint = () => screen;
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    await advance();
    assert.equal(roomFor([], await readDeliveries("team"), []).activity[0].text, "writer · Waiting");
    await advance(2);
    for (let look = 0; look < 15; look += 1) await advance(6);
    assert.deepEqual([sent(), roomFor([], await readDeliveries("team"), []).activity[0].text], [[], "writer · Waiting: can't see the text box in its terminal"]);
    const way = wayToContinue("writer");
    assert.equal(way.label, "Continue anyway");
    way.press();
    await advance(1);
    assert.deepEqual(firstLines(), ["[room team #1]"]);
    await answer("Yes");
    assert.equal(await isClear(readBot("writer"), "restart"), false);
  });
}

test("slow readings don't restart the count of the notice", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await canSendTo(readBot("writer"));
  const [since] = Object.values(world.shared["bots.texts"]).map((seen) => seen.since);
  for (let look = 0; look < 4; look += 1) {
    ahead += 15000;
    await canSendTo(readBot("writer"));
  }
  assert.equal(unreadTerminals()[0].since, since);
});

test("Continue anyway lasts until the next good reading", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  continueAnyway("writer", "send");
  assert.deepEqual([await canSendTo(readBot("writer")), await canSendTo(readBot("writer"))], [true, true]);
  type("half a text");
  assert.equal(await canSendTo(readBot("writer")), false);
  world.paint = () => ({ stdout: "Hello" });
  ahead += 6000;
  assert.equal(await canSendTo(readBot("writer")), false);
});

test("the room and the phone say that the box isn't visible, the wait keeps its start, and the button of the room sends", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  await advance();
  await advance(2);
  const [{ since }] = unreadTerminals();
  for (let look = 0; look < 5; look += 1) await advance(6);
  assert.equal(unreadTerminals()[0].since, since);
  assert.match(requestStatus("writer", "unread", "idle"), /can't see the text box/);
  const room = new RoomChat();
  const view = { ...cx, notify() {} };
  room.init(view);
  selectRoom("team");
  room.render(view);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const shown = room.render(view);
  assert.match(texts(shown).join(" "), /Can't see the text box in the terminal of writer.*Continue anyway.*Open terminal/);
  press(shown, "continue-writer", view);
  await advance(1);
  assert.deepEqual(firstLines(), ["[room team #1]"]);
});

test("Continue anyway ends 30 seconds after the press, also when a restart reads the terminal all the time", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  continueAnyway("writer", "send");
  for (let look = 0; look < 5; look += 1) {
    ahead += 5000;
    assert.equal(await isClear(readBot("writer"), "restart"), false);
  }
  assert.equal(await canSendTo(readBot("writer")), true);
  ahead += 6000;
  assert.equal(await isClear(readBot("writer"), "restart"), false);
  assert.deepEqual([await canSendTo(readBot("writer")), wayToContinue("writer")?.label], [false, "Continue anyway"]);
});

test("a clock that goes back doesn't make a permission or a wait longer", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  continueAnyway("writer", "send");
  ahead -= 29000;
  assert.equal(await canSendTo(readBot("writer")), false);
  ahead -= 300000;
  type("");
  assert.equal(await canSendTo(readBot("writer")), true);
});

test("a permission to restart is only for the change that asked, also when two changes wait", async () => {
  world.paint = () => ({ stdout: "Select model" });
  const restart = new SafeRestart();
  restart.askFor("writer", { id: 1 });
  await isClear(readBot("writer"), "restart");
  ahead += 2000;
  await isClear(readBot("writer"), "restart");
  continueAnyway("writer", "restart");
  restart.askFor("writer", { id: 1 });
  await isClear(readBot("writer"), "restart");
  continueAnyway("writer", "send");
  assert.equal(isRestartAllowed("writer"), true);
  restart.askFor("writer", { id: 2 });
  assert.equal(isRestartAllowed("writer"), false);
});

test("allowing the restart takes back what Continue anyway allowed", async () => {
  world.paint = () => ({ stdout: "Hello" });
  await canSendTo(readBot("writer"));
  ahead += 2000;
  await canSendTo(readBot("writer"));
  continueAnyway("writer", "send");
  ahead += 5000;
  await isClear(readBot("writer"), "restart");
  continueAnyway("writer", "restart");
  assert.deepEqual([await canSendTo(readBot("writer")), await isClear(readBot("writer"), "restart")], [false, true]);
});

for (const [what, change] of [
  ["a good reading", async () => (type(""), await canSendTo(readBot("writer")))],
  ["a new terminal", async () => (world.addresses = { writer: "t9" })],
  ["half a minute without a reading", async () => (ahead += 31000)],
  ["opening the app again", async () => {
    const { writer } = world.shared["bots.texts"];
    world.shared["bots.texts"] = { writer: { ...writer, allowed: { send: started - 1 } } };
  }],
]) {
  test(`${what} ends what Continue anyway allowed`, async () => {
    world.paint = () => ({ stdout: "Hello" });
    await canSendTo(readBot("writer"));
    ahead += 2000;
    await canSendTo(readBot("writer"));
    continueAnyway("writer", "send");
    assert.equal(await canSendTo(readBot("writer")), true);
    await change();
    world.paint = () => ({ stdout: "Hello" });
    assert.equal(await canSendTo(readBot("writer")), false);
  });
}

test("a room message and a direct message never go out at the same time", async () => {
  const chat = new BotsChat();
  chat.init({ ...cx, notify() {} }, null);
  await createRoom("team", ["writer", "planner"]);
  await postMessage("team", "", "Hi", 0, ["writer"]);
  chat.enqueue("writer", "Hello", null);
  const spawned = [];
  const view = { notify() {}, spawn: (work) => spawned.push(work(view)) };
  const deliverDirect = async () => {
    chat.deliverWaiting(view);
    await Promise.all(spawned.splice(0));
  };
  world.paint = () => {
    chat.deliverWaiting(view);
    return painted("");
  };
  await advance();
  await Promise.all(spawned);
  assert.deepEqual([firstLines(), chat.outgoingOf("writer")[0].state], [["[room team #1]"], "waiting"]);
  await deliverDirect();
  assert.deepEqual(firstLines(), ["[room team #1]", "Hello"]);
});

test("a message in the queue of Claude Code is not text that was not sent", () => {
  const gray = "\x1b[0m\x1b[38;2;168;168;168m";
  const queue = `${gray}\x1b[48;2;50;50;50m❯ Second question\x1b[0m\n${gray}  ⎿  Queued · ctrl+enter to send now\x1b[0m\n\n✽ Razzle-dazzling… ${gray}(25s)\x1b[0m\n`;
  const screen = (prompt) => `${queue}\n${edge}\n${gray}❯ \x1b[0m${prompt}\n${edge}\n  ⏵⏵ auto mode on`;
  assert.equal(draftIn(screen("\x1b[7mP\x1b[0m\x1b[2mress up to edit queued messages\x1b[0m")), "");
  assert.equal(draftIn(screen("half\x1b[7m \x1b[0m")), "half");
});

const screens = new URL("./screens/", import.meta.url);
const screenOf = (name) => readFileSync(new URL(name, screens), "utf8");

test("no question is taken for the text box", () => {
  const read = readdirSync(screens).filter((name) => name.endsWith(".txt")).map((name) => [name, draftIn(screenOf(name))]);
  assert.ok(read.length > 30);
  assert.deepEqual(read.filter(([, draft]) => draft !== null), []);
});

for (const [what, output] of [
  ["the sign of the box", `     ${"─".repeat(40)}\n     ❯ `],
  ["the sign of the box at the start of a line", `     ${"─".repeat(40)}\n❯ `],
  ["dashes at the start of a line", `${"─".repeat(40)}\n     ❯ `],
  ["dashes at the start of a line and the sign two lines below", `${"─".repeat(40)}\n\n❯ `],
  ["dashes at the start of a line and another sign", `${"─".repeat(40)}\n❯❯`],
]) {
  test(`a question after an output with ${what} is not the text box`, () => {
    assert.equal(draftIn(`⏺ Bash\n${output}\n\n${edge}\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`), null);
  });
}

for (const [what, lines, draft] of [
  ["empty", ["❯\u00a0 "], ""],
  ["empty, with only its sign", ["❯\u00a0"], ""],
  ["empty, with a dim sign", ["\x1b[0m\x1b[2m\x1b[38;5;7m❯ \x1b[0m\x1b[7m \x1b[0m"], ""],
  ["with a suggestion", ['❯\u00a0\x1b[7mT\x1b[0m\x1b[2mry "fix the tests"\x1b[0m'], ""],
  ["with text", ["❯\u00a0half a word "], "half a word"],
  ["with a command", ["!\u00a0ls "], "!\u00a0ls"],
  ["with only the sign of a command", ["!\u00a0 "], "!"],
  ["with the sign of a command and a space", ["!\u00a0  "], "!"],
  ["with the sign of a command and nothing after it", ["!"], "!"],
  ["with a slash", ["❯\u00a0/ "], "/"],
  ["with a hash", ["❯\u00a0# "], "#"],
  ["with an ampersand", ["❯\u00a0& "], "&"],
  ["with several lines", ["❯\u00a0one     ", "  two", "  three "], "one     \n  two\n  three"],
  ["with an empty first line", ["❯\u00a0", "  two "], "two"],
]) {
  test(`the text box of the real Claude Code is read ${what}, also in a narrow terminal`, () => {
    for (const width of [20, 200]) {
      const side = `\x1b[38;2;136;136;136m${"─".repeat(width)}\x1b[0m`;
      assert.equal(draftIn(["⏺ Done", "", side, ...lines, side, "  ⏵⏵ auto mode on"].join("\r\n")), draft);
    }
  });
}

const chatOf = (text) => {
  const spawned = [];
  const view = { ...cx, notify() {}, spawn: (work) => spawned.push(work(view)) };
  const chat = new BotsChat();
  chat.init(view, null);
  chat.enqueue("writer", text, null);
  const deliver = async () => {
    chat.deliverWaiting(view);
    await Promise.all(spawned.splice(0));
  };
  return Object.assign(deliver, { shown: () => texts(chat.pending(readBot("writer"), chat.outgoingOf("writer")[0])) });
};

const ways = {
  "a message of the chat": async () => chatOf("Hello"),
  "a room message": async () => {
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    return advance;
  },
  "a card": async () => {
    await tasks.createTask({ title: "Count", details: "", bot: "writer" });
    await tasks.startTask(1, "todo");
    return advance;
  },
};

test("a message waits while the terminal has only the sign of a command, the chat says why, and it goes once when the sign is gone", async () => {
  world.paint = () => ({ stdout: ["Hello", edge, "!\u00a0 ", edge, "  ! for shell mode"].join("\n") });
  const deliver = await ways["a message of the chat"]();
  await deliver();
  ahead += 6000;
  await deliver();
  assert.deepEqual(sent(), []);
  assert.ok(deliver.shown().includes("Waits for text not sent in the terminal"));
  type("");
  ahead += 6000;
  await deliver();
  await deliver();
  assert.equal(sent().length, 1);
});

for (const [what, prepareWay, status] of [...Object.entries(ways).map((way) => [...way, "idle"]), ["a message of the chat", ways["a message of the chat"], "working"]]) {
  test(`${what} waits for a permission that the app can't recognize in a bot that is ${status}, and goes once after the answer`, async () => {
    world.bots.writer = status;
    world.paint = () => ({ stdout: screenOf("long-line.txt") });
    const deliver = await prepareWay();
    for (let look = 0; look < 5; look += 1) {
      await deliver();
      ahead += 6000;
    }
    assert.deepEqual(world.hc.filter(([name]) => ["send", "keys", "interrupt"].includes(name)), []);
    type("");
    await deliver();
    await deliver();
    assert.equal(sent().length, 1);
  });
}

test("the reading ends when the box arrives, also in two parts, and doesn't wait for the program", () => {
  const program = `${world.home}/screen.sh`;
  writeFileSync(program, `printf 'Hello\\n${"─".repeat(20)}\\n'; sleep 0.2; printf '> half\\n${"─".repeat(20)}\\n'; exec sleep 20`);
  const start = realNow();
  const screen = execFileSync("perl", ["-e", watch, "sh", program], { encoding: "utf8" });
  assert.match(screen, /> half\n─{20}/);
  assert.ok(realNow() - start < 5000);
});

const scrolled = (arrow, count, width) => `\x1b[0m\x1b[38;2;136;136;136m─── ${arrow} ${count} more ${"─".repeat(width - 13)}\x1b[0m`;
const plainEdge = (width) => `\x1b[0m\x1b[38;2;136;136;136m${"─".repeat(width)}\x1b[0m`;
const tallBoxes = (width) => ({
  "at its end": [scrolled("↑", 94, width), "  line 94", "  the end ", plainEdge(width)],
  "in its middle": [scrolled("↑", 43, width), "  line 43", "  line 44", scrolled("↓", 51, width)],
  "at its start": [plainEdge(width), "❯\u00a0line 0 ", "  line 1", scrolled("↓", 94, width)],
  "at its start, with only empty lines in sight": [plainEdge(width), "❯\u00a0 ", "  ", scrolled("↓", 94, width)],
  "with only empty lines in sight": [scrolled("↑", 43, width), "  ", "  ", scrolled("↓", 51, width)],
});

for (const place of Object.keys(tallBoxes(20))) {
  test(`a draft taller than the screen, ${place}, holds the message as text not sent, without Continue anyway`, async () => {
    for (const width of [20, 40, 120]) assert.ok(draftIn(["⏺ Done", ...tallBoxes(width)[place], "  ⏵⏵ auto mode on"].join("\r\n")));
    world.paint = () => ({ stdout: ["⏺ Done", ...tallBoxes(60)[place], "  ⏵⏵ auto mode on"].join("\r\n") });
    await createRoom("team", ["writer", "planner"]);
    await postMessage("team", "", "Hi", 0, ["writer"]);
    for (let look = 0; look < 6; look += 1) await advance(6);
    assert.deepEqual(sent(), []);
    assert.equal(roomFor([], await readDeliveries("team"), []).activity[0].text, `writer · ${waiting.replace("the terminal of writer", "its terminal")}`);
    assert.equal(wayToContinue("writer"), null);
    type("");
    await advance(6);
    assert.deepEqual(firstLines(), ["[room team #1]"]);
  });
}

test("a line of the conversation that looks like the edge of a tall box doesn't hide an empty box", () => {
  assert.equal(draftIn(["─── ↑ 94 more ─────────", "⏺ Done", plainEdge(60), "❯\u00a0", plainEdge(60)].join("\n")), "");
});
