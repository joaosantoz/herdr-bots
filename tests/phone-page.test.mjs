import "./support/register.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { appHome, world } from "./support/herdr.mjs";

const beforeHerdrOpened = Date.now() - 1000;
await import("../mods/bots/board.js");
const { PhonePage } = await import("../mods/bots/phone-page.js");
const { refusalOf } = await import("../mods/bots/phone-text.js");
const { boardFor, conversationFor, stateFor } = await import("../mods/bots/phone-views.js");
const rooms = await import("../mods/bots/rooms.js");
const tasks = await import("../mods/bots/tasks.js");
const { Board, groupsOf } = await import("../mods/bots/board.js");
const { query } = await import("../mods/bots/database.js");
const files = await import("../mods/bots/phone-files.js");
const { PhoneSettings } = await import("../mods/bots/phone-settings.js");
const { projectFolder } = await import("../mods/bots/transcript.js");
const { press, texts } = await import("./support/gpui.mjs");
const { readBot } = await import("../mods/bots/team.js");
const { hold, isHeld, isResting, release: free } = await import("../mods/bots/bot-lock.js");

const folder = join(appHome(), "bots-phone");
const spawned = [];
const cx = { spawn: (work) => spawned.push(work(cx)), notify() {} };
const messagePath = (id) => join(folder, "messages", `${id}.json`);
const load = (name) => JSON.parse(readFileSync(join(folder, name), "utf8"));
const stateOf = (id) => load(`messages/${id}.json`).state;
const sends = () => world.hc.filter(([name]) => name === "send");
const shown = () => ({ bots: ["ana", "bia"].map((name) => ({ ...readBot(name), last: null })), roomRow: (room) => ({ name: room.name, room: true, bots: room.members.map(readBot), status: "idle", last: { ...room.last, text: room.last.text ?? "", received: true } }), waiting: [] });

async function settled() {
  while (spawned.length) await spawned.shift();
}

function pageNow() {
  const page = new PhonePage();
  page.init({ timer: { every() {} } }, shown);
  return page;
}

async function advance(page) {
  await page.follow(cx);
  await settled();
}

async function inTwoMinutes(work) {
  const now = Date.now;
  Date.now = () => now() + 120_000;
  try {
    await work();
  } finally {
    Date.now = now;
  }
}

async function endDoubt() {
  const page = pageNow();
  await advance(page);
  await inTwoMinutes(async () => {
    await advance(page);
    await advance(page);
  });
}

function receive(changes = {}) {
  const message = { id: randomUUID(), bot: "ana", text: "hello", time: Date.now(), state: "waiting", ...changes };
  writeFileSync(messagePath(message.id), JSON.stringify(message));
  return message.id;
}

function record(text, time = new Date().toISOString()) {
  const path = projectFolder(`${world.home}/botz/ana`);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "one.jsonl"), [
    { type: "user", uuid: "u1", timestamp: time, message: { content: text } },
    { type: "assistant", uuid: "a1", timestamp: time, message: { content: [{ type: "text", text: "the answer" }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(""));
}

const answerNetwork = (network) => writeFileSync(join(appHome(), "mods/bots/phone/server.pl"), `print '${JSON.stringify(network)}' if $ARGV[0] eq '--network';\n`);

beforeEach(async () => {
  [appHome(), `${world.home}/botz`, `${world.home}/.claude`].forEach((path) => rmSync(path, { recursive: true, force: true }));
  mkdirSync(join(appHome(), "mods/bots/phone"), { recursive: true });
  mkdirSync(`${world.home}/botz`, { recursive: true });
  answerNetwork({ address: "192.168.1.10", router: "aa:bb:cc:dd:ee:ff" });
  Object.assign(world, { shared: { "bots.agents": { ana: "claude", bia: "claude" } }, bots: { ana: "idle", bia: "idle" }, hc: [], onHc: null, failedHc: null, notified: [] });
  world.writeTextFile = (path, text, expected) => {
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current !== expected) throw new Error("The file changed outside Herdr");
    writeFileSync(path, text);
  };
});

async function turnedOn() {
  assert.equal(await files.turnOn(), null);
  mkdirSync(join(folder, "messages"));
  writeFileSync(join(folder, "config.json"), JSON.stringify({ ...load("config.json"), since: Date.now() - 1000 }));
}

test("a page that was never turned on writes nothing", async () => {
  await advance(pageNow());
  assert.equal(existsSync(folder), false);
});

test("an open page shows the bots and a sign of life, in files that only the user reads", async () => {
  await turnedOn();
  await advance(pageNow());
  assert.deepEqual(load("state.json").bots.map(({ name, status, can_write }) => [name, status, can_write]), [["ana", "idle", true], ["bia", "idle", true]]);
  assert.ok(Date.now() - load("alive.json") < 5000);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.deepEqual(["config.json", "state.json", "alive.json"].map((name) => statSync(join(folder, name)).mode & 0o777), [0o600, 0o600, 0o600]);
});

test("a bot that needs the user comes first, with the reason", () => {
  const bot = (name, status) => ({ name, status, action: null, last: { text: "**hi**\nthere", time: "2026-01-01", received: true } });
  const { bots } = stateFor({ bots: [bot("ana", "idle"), bot("bia", "blocked")], rooms: [], waiting: [{ kind: "question", bot: bot("bia", "blocked") }] });
  assert.deepEqual(bots.map(({ name, needs, can_write, last }) => [name, needs, can_write, last.text]), [["bia", "needs a permission or an answer", false, "hi there"], ["ana", null, true, "hi there"]]);
});

test("a message goes once, as the user's, and leaves the queue when the conversation has it", async () => {
  await turnedOn();
  const page = pageNow();
  const id = receive({ text: "ask @bia" });
  await advance(page);
  await advance(page);
  assert.deepEqual(sends(), [["send", "--json", "--", "t-ana", "ask @bia "]]);
  assert.equal(stateOf(id), "sent");
  record("ask @bia");
  writeFileSync(join(folder, "open.json"), JSON.stringify({ "bot:ana": Date.now() }));
  page.done = {};
  await advance(page);
  assert.equal(existsSync(messagePath(id)), false);
  assert.equal(existsSync(join(folder, "done", id)), true);
  const conversation = load(files.conversationFile("bot:ana"));
  assert.deepEqual(conversation.items.map(({ kind, text }) => [kind, text]), [["mine", "ask \ue000bia\ue001@bia\ue002"], ["reply", "the answer"]]);
  assert.deepEqual(conversation.outgoing, []);
});

test("a message waits for text not sent in the terminal, the page says why, and it goes once when the text is gone", async () => {
  const box = (text) => ({ stdout: `${"─".repeat(20)}\n❯ ${text}\n${"─".repeat(20)}` });
  world.paint = () => box("half a text");
  await turnedOn();
  const page = pageNow();
  const id = receive();
  world.bots.ana = "working";
  await advance(page);
  writeFileSync(join(folder, "open.json"), JSON.stringify({ "bot:ana": Date.now() }));
  page.done = {};
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id), load(files.conversationFile("bot:ana")).outgoing[0].wait], [0, "waiting", "text"]);
  world.paint = () => box("");
  world.shared["bots.texts"] = {};
  await advance(page);
  await advance(page);
  world.paint = null;
  assert.deepEqual([sends().length, stateOf(id)], [1, "sent"]);
});

test("a message of the phone waits for a permission that the app can't recognize, and goes once after the answer", async () => {
  const screen = readFileSync(new URL("./screens/long-line.txt", import.meta.url), "utf8");
  world.paint = () => ({ stdout: screen });
  await turnedOn();
  const page = pageNow();
  const id = receive();
  world.bots.ana = "working";
  await advance(page);
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id)], [0, "waiting"]);
  world.paint = null;
  world.shared["bots.texts"] = {};
  await advance(page);
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id)], [1, "sent"]);
});

test("two lists open at the same time send a message only once", async () => {
  await turnedOn();
  const id = receive();
  const states = [];
  let release;
  const held = new Promise((resolve) => (release = resolve));
  world.onHc = () => {
    states.push(stateOf(id));
    return held;
  };
  await pageNow().follow(cx);
  for (let turn = 0; turn < 12000 && !states.length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await pageNow().follow(cx);
  release();
  await settled();
  assert.deepEqual(states, ["sending"]);
  assert.equal(sends().length, 1);
  assert.deepEqual(world.notified, []);
});

test("a message sent during a restart waits, and goes once to the new terminal", async () => {
  await turnedOn();
  const page = pageNow();
  const id = receive();
  const turn = hold("ana");
  const untouched = statSync(messagePath(id)).mtimeMs;
  await advance(page);
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id), statSync(messagePath(id)).mtimeMs], [0, "waiting", untouched]);
  free(turn);
  page.read = () => {
    const before = shown();
    world.addresses = { ana: "t-new" };
    return before;
  };
  const seen = [];
  world.onHc = () => seen.push(isHeld("ana"));
  await advance(page);
  await advance(page);
  world.addresses = null;
  assert.deepEqual(sends().map((args) => args[3]), ["t-new"]);
  assert.deepEqual([stateOf(id), seen, isHeld("ana"), isResting("ana")], ["sent", [true], false, true]);
});

test("a restart that starts while the page prepares the message holds it", async () => {
  await turnedOn();
  const page = pageNow();
  const id = receive();
  let turn;
  page.deliverWaiting(await files.readMessages(), ["bot:ana"], { spawn: (work) => {
    turn = hold("ana");
    spawned.push(work());
  } });
  await settled();
  assert.deepEqual([sends().length, stateOf(id), page.sending.size, isHeld("ana")], [0, "waiting", 0, true]);
  free(turn);
});

for (const [what, change] of [["turned off", { enabled: false }], ["turned on again", { since: Date.now() + 3600000 }]]) {
  test(`a page ${what} after it took the message leaves the bot free and the message waiting`, async () => {
    await turnedOn();
    const page = pageNow();
    const id = receive();
    const write = world.writeTextFile;
    let taken = 0;
    world.writeTextFile = (path, text, expected) => {
      write(path, text, expected);
      if (!text.includes('"sending"')) return;
      taken += 1;
      writeFileSync(join(folder, "config.json"), JSON.stringify({ ...load("config.json"), ...change }));
    };
    page.deliverWaiting(await files.readMessages(), ["bot:ana"], cx);
    await settled();
    assert.deepEqual([taken, sends().length, stateOf(id), page.sending.size, isHeld("ana")], [1, 0, "waiting", 0, false]);
  });
}

test("a room message is recorded while a bot of the room restarts", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  const id = receiveInRoom("hello");
  const turn = hold("ana");
  await advance(page);
  assert.deepEqual([stateOf(id), (await rooms.readMessages("team")).length, isHeld("ana")], ["sent", 1, true]);
  free(turn);
});

test("a message that couldn't be saved leaves the bot free", async () => {
  await turnedOn();
  const page = pageNow();
  receive();
  const messages = await files.readMessages();
  world.writeTextFile = () => {
    throw new Error("The file changed outside Herdr");
  };
  page.deliverWaiting(messages, ["bot:ana"], cx);
  await settled();
  assert.deepEqual([sends().length, isHeld("ana")], [0, false]);
});

test("messages wait while the bot can't receive them, and go in order", async () => {
  await turnedOn();
  const page = pageNow();
  const [first, second] = [receive({ time: Date.now() }), receive({ text: "second", time: Date.now() + 1 })];
  for (const status of ["blocked", "starting", "offline"]) {
    world.bots.ana = status;
    await advance(page);
  }
  world.bots.ana = "idle";
  world.shared["bots.handoffs"] = { ana: {} };
  await advance(page);
  assert.deepEqual([sends().length, stateOf(first), stateOf(second)], [0, "waiting", "waiting"]);
  world.shared["bots.handoffs"] = {};
  world.bots.ana = "working";
  await advance(page);
  await advance(page);
  assert.deepEqual(sends().map((args) => args.at(-1)), ["hello", "second"]);
});

test("a failed message is never sent again by itself, and its replacement goes", async () => {
  await turnedOn();
  const page = pageNow();
  world.failedHc = "send";
  const failed = receive();
  await advance(page);
  world.failedHc = null;
  await advance(page);
  assert.deepEqual([stateOf(failed), sends().length], ["failed", 1]);
  const again = receive({ text: "again", replaces: failed });
  await advance(page);
  assert.equal(existsSync(messagePath(failed)), false);
  assert.equal(stateOf(again), "sent");
});

async function failedAndHeld() {
  await turnedOn();
  const page = pageNow();
  const time = Date.now();
  world.failedHc = "send";
  const failed = receive({ text: "first", time });
  await advance(page);
  world.failedHc = null;
  const [second, third] = [receive({ text: "second", time: time + 1 }), receive({ text: "third", time: time + 2 })];
  await advance(page);
  await advance(page);
  return { page, time, failed, second, third };
}
const sentTexts = () => sends().map((args) => args.at(-1));

test("a failed message from the phone holds the next ones, which say why", async () => {
  const { page, second, third } = await failedAndHeld();
  assert.deepEqual([sentTexts(), stateOf(second), stateOf(third)], [["first"], "waiting", "waiting"]);
  writeFileSync(join(folder, "open.json"), JSON.stringify({ "bot:ana": Date.now() }));
  page.done = {};
  await advance(page);
  assert.deepEqual(load(files.conversationFile("bot:ana")).outgoing.map(({ text, state, held }) => [text, state, held]), [["first", "failed", false], ["second", "waiting", true], ["third", "waiting", true]]);
  receive({ bot: "bia", text: "other" });
  await advance(page);
  assert.deepEqual(sentTexts(), ["first", "other"]);
});

test("the user is told of a failed message from the phone, also when Herdr closed", async () => {
  await failedAndHeld();
  assert.deepEqual(world.notified.map(({ title }) => title), ["The message from your phone to ana may not have arrived"]);
  world.notified = [];
  receive({ bot: "bia", state: "sending", sentAt: Date.now() - 61_000 });
  await endDoubt();
  assert.deepEqual(world.notified.map(({ title }) => title), ["The message from your phone to bia may not have arrived"]);
});

test("a failed message to a room holds the next ones to that room", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  receiveInRoom("first", { state: "failed", time: Date.now() });
  const second = receiveInRoom("second", { time: Date.now() + 1 });
  await advance(pageNow());
  assert.deepEqual([stateOf(second), await rooms.readMessages("team")], ["waiting", []]);
});

test("a message that was not sent goes after a failed one when it is sent again", async () => {
  await turnedOn();
  const time = Date.now();
  const old = receive({ text: "old", state: "unsent", time });
  receive({ text: "first", state: "failed", time: time + 1 });
  const again = receive({ text: "old", time: time + 2, replaces: old });
  const page = pageNow();
  await advance(page);
  await advance(page);
  assert.deepEqual([sends().length, stateOf(again), existsSync(messagePath(old))], [0, "waiting", false]);
});

test("removing the failed message on the phone sends the next ones once, in order", async () => {
  const { page, failed } = await failedAndHeld();
  await files.finishMessage({ id: failed });
  for (const _time of Array(4).keys()) await advance(page);
  assert.deepEqual(sentTexts(), ["first", "second", "third"]);
});

test("sending the failed message again keeps its place, also when it fails twice", async () => {
  const { page, time, failed } = await failedAndHeld();
  world.failedHc = "send";
  const again = receive({ text: "first", time: time + 10, replaces: failed });
  await advance(page);
  await advance(page);
  assert.deepEqual([sentTexts(), stateOf(again), existsSync(messagePath(failed))], [["first", "first"], "failed", false]);
  world.failedHc = null;
  receive({ text: "first", time: time + 20, replaces: again });
  for (const _time of Array(5).keys()) await advance(page);
  assert.deepEqual(sentTexts(), ["first", "first", "first", "second", "third"]);
});

test("a message that was going out when Herdr closed is not sent twice", async () => {
  await turnedOn();
  const lost = receive({ state: "sending", sentAt: Date.now() - 61_000 });
  await advance(pageNow());
  assert.equal(stateOf(lost), "sending");
  const recent = receive({ bot: "bia", state: "sending", sentAt: Date.now() + 100_000 });
  await endDoubt();
  assert.deepEqual([stateOf(lost), stateOf(recent), sends().length], ["failed", "sending", 0]);
});

test("a message that was going out when Herdr closed leaves the queue when the conversation has it, and the next one goes", async () => {
  await turnedOn();
  const arrived = receive({ state: "sending", sentAt: Date.now() - 61_000 });
  const next = receive({ text: "next", time: Date.now() + 1 });
  record("hello");
  const page = pageNow();
  await advance(page);
  await advance(page);
  assert.deepEqual([existsSync(messagePath(arrived)), stateOf(next), sentTexts(), world.notified], [false, "sent", ["next"], []]);
});

test("one message in the conversation confirms only one from the phone", async () => {
  await turnedOn();
  const time = Date.now();
  const first = receive({ state: "sent", sentAt: time - 62_000, time: time - 1000 });
  const second = receive({ state: "sending", sentAt: time - 61_000, time: time - 900 });
  record("hello");
  await advance(pageNow());
  assert.deepEqual([existsSync(messagePath(first)), stateOf(second)], [false, "sending"]);
  await endDoubt();
  assert.equal(stateOf(second), "failed");
});

test("a command of the agent leaves the queue when it is sent", async () => {
  await turnedOn();
  const id = receive({ text: "/clear" });
  await advance(pageNow());
  assert.equal(existsSync(join(folder, "done", id)), true);
});

test("a waiting message with keys or a command of the agent is never sent, and the user is told", async () => {
  await turnedOn();
  for (const text of ["!ls", "\n ！ls", "/permissions", "exit", " :q\n", "\u200b!ls", "\ufe0f!ls", "\u3164!ls", "hello\x1b[201~", "a\rb", "a\x9bZ"]) {
    const id = receive({ text });
    await advance(pageNow());
    assert.equal(stateOf(id), "failed", JSON.stringify(text));
    rmSync(messagePath(id));
  }
  assert.deepEqual(sends(), []);
  assert.match(world.notified.at(-1).body, /It was not sent/);
});

test("a message to a room can start with ! because the bots receive it after a line of the app", () => {
  assert.equal(refusalOf({ room: "team", text: "!wow" }), null);
  assert.match(refusalOf({ room: "team", text: "a\x1b[Z" }), /act as keys/);
  assert.match(refusalOf({ bot: "ana", text: "!wow" }), /can't start/);
});

test("text with tabs, lines, accents and a ! inside arrives the same", async () => {
  await turnedOn();
  const text = "Olá!\n\tção ! /x\n!no meio";
  receive({ text });
  await advance(pageNow());
  assert.deepEqual(sends().map((args) => args.at(-1)), [text]);
});

test("turning the page off erases the copies and marks what was waiting as not sent, for good", async () => {
  await turnedOn();
  const page = pageNow();
  world.bots.ana = "blocked";
  const id = receive();
  record("before");
  writeFileSync(join(folder, "open.json"), JSON.stringify({ "bot:ana": Date.now() }));
  await files.newCode();
  await advance(page);
  assert.equal(existsSync(join(folder, files.conversationFile("bot:ana"))), true);
  await files.turnOff();
  assert.deepEqual(["state.json", "open.json", "pairing.json", "conversations"].filter((name) => existsSync(join(folder, name))), []);
  assert.equal(stateOf(id), "unsent");
  const late = receive();
  world.bots.ana = "idle";
  await advance(page);
  assert.equal(stateOf(late), "unsent");
  await files.turnOn();
  await advance(page);
  assert.deepEqual([stateOf(id), stateOf(late), sends().length], ["unsent", "unsent", 0]);
});

test("a message from before the page was turned on again is not sent", async () => {
  await turnedOn();
  const id = receive({ time: Date.now() - 5000 });
  await advance(pageNow());
  assert.deepEqual([stateOf(id), sends().length], ["unsent", 0]);
});

test("a message already in the conversation while it goes out still ends well", async () => {
  await turnedOn();
  const page = pageNow();
  const id = receive();
  world.onHc = async () => {
    record("hello");
    await page.showConversation("ana");
  };
  await advance(page);
  assert.deepEqual([stateOf(id), world.notified], ["sent", []]);
});

test("a copy that was erased is written again", async () => {
  await turnedOn();
  const page = pageNow();
  await advance(page);
  rmSync(join(folder, "state.json"));
  await advance(page);
  assert.ok(existsSync(join(folder, "state.json")));
});

test("nothing is marked as not sent before the list of bots is read", async () => {
  await turnedOn();
  const id = receive();
  const page = new PhonePage();
  page.init({ timer: { every() {} } }, () => false);
  await advance(page);
  assert.equal(stateOf(id), "waiting");
});

test("turning the page off erases the copies even when a message changes meanwhile", async () => {
  await turnedOn();
  await advance(pageNow());
  receive();
  const write = world.writeTextFile;
  world.writeTextFile = (path, ...rest) => {
    if (path.includes("/messages/")) throw new Error("The file changed outside Herdr");
    write(path, ...rest);
  };
  await files.turnOff();
  assert.equal(existsSync(join(folder, "state.json")), false);
});

test("a message to a bot that is gone is marked as not sent", async () => {
  await turnedOn();
  const id = receive({ bot: "old" });
  await advance(pageNow());
  assert.equal(stateOf(id), "unsent");
});

test("a conversation that no phone has open is not copied", async () => {
  await turnedOn();
  record("hello");
  writeFileSync(join(folder, "open.json"), JSON.stringify({ "bot:ana": Date.now() - 60_000 }));
  await advance(pageNow());
  assert.equal(existsSync(join(folder, "conversations")), false);
});

test("a long conversation keeps its newest messages", () => {
  const items = Array.from({ length: 5 }, (_value, index) => ({ kind: "reply", id: String(index), time: "2026-01-01", text: "a".repeat(90_000) }));
  const { older, items: kept } = conversationFor(items, []);
  assert.deepEqual([older, kept.map(({ id }) => id)], [true, ["3", "4"]]);
  assert.equal(conversationFor([{ ...items[0], text: "a".repeat(300_000) }], []).items.length, 1);
  assert.deepEqual(conversationFor([], []), { older: false, items: [], outgoing: [] });
});

test("the phone shows the last answer of a card below its line", () => {
  const answer = { kind: "reply", id: "a", time: "2026-01-02", text: "Three\nRESULT: done" };
  const { items } = conversationFor([{ kind: "event", id: "t", time: "2026-01-01", title: "Worked on the task Count", detail: answer.text, answer }], []);
  assert.deepEqual(items.map(({ kind, title, text }) => [kind, title ?? text]), [["steps", "Worked on the task Count"], ["reply", "Three"]]);
});

test("the code is not saved anywhere, only its hash", async () => {
  await turnedOn();
  const { text, expires } = await files.newCode();
  assert.match(text, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.ok(expires - Date.now() <= 5 * 60_000);
  const saved = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join();
  [text, text.replace("-", "")].forEach((code) => assert.ok(![saved, JSON.stringify(world.shared), JSON.stringify(world.hc)].some((found) => found.includes(code))));
});

test("the page doesn't turn on in a Wi-Fi that the app can't recognize", async () => {
  answerNetwork({ problem: "unknown_network" });
  assert.equal(await files.turnOn(), "unknown_network");
  assert.equal(existsSync(folder), false);
});

test("the settings turn the page on, make a code, list the phones and remove one", async () => {
  const settings = new PhoneSettings();
  const pressed = async (id) => {
    press(settings.render(), id, cx);
    await settled();
    return texts(settings.render()).join("\n");
  };
  assert.match(await pressed("phone-on"), /Opening the page/);
  writeFileSync(join(folder, "server.json"), JSON.stringify({ open: true, address: "192.168.1.10", name: "home.local", port: 4820 }));
  assert.match(await pressed("phone-pair"), /http:\/\/home\.local:4820\n.*http:\/\/192\.168\.1\.10:4820\n[A-Z2-9]{4}-[A-Z2-9]{4}\n/);
  mkdirSync(join(folder, "phones"));
  writeFileSync(join(folder, "phones/0123456789abcdef.json"), JSON.stringify({ id: "0123456789abcdef", name: "iPhone", paired: Date.now(), expires: Date.now() + 1000 }));
  rmSync(join(folder, "pairing.json"));
  await settings.refresh(cx);
  assert.match(texts(settings.render()).join("\n"), /Pair a phone\niPhone, paired/);
  assert.doesNotMatch(await pressed("phone-remove-0123456789abcdef"), /iPhone/);
  assert.deepEqual(readdirSync(join(folder, "phones")), []);
  writeFileSync(join(folder, "server.json"), JSON.stringify({ open: false, problem: "other_network" }));
  await settings.refresh(cx);
  assert.match(texts(settings.render()).join("\n"), /not the Wi-Fi where you turned the page on.*\nUse on this Wi-Fi/);
  assert.doesNotMatch(await pressed("phone-off"), /Wi-Fi where/);
  assert.equal(load("config.json").enabled, false);
});

async function roomWith(...members) {
  await rooms.createRoom("team", members);
  return "team";
}

const receiveInRoom = (text, changes = {}) => receive({ bot: undefined, room: "team", text, ...changes });
const openView = (key) => writeFileSync(join(folder, "open.json"), JSON.stringify({ [key]: Date.now() }));
const deliveriesOf = async () => (await rooms.readDeliveries("team")).map(({ bot, state }) => [bot, state]);

test("a room message is recorded once as the user's and calls the bot it names", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  const id = receiveInRoom("look at this @bia");
  await advance(page);
  await advance(page);
  assert.equal(stateOf(id), "sent");
  assert.deepEqual((await rooms.readMessages("team")).map(({ sender, text }) => [sender, text]), [["", "look at this @bia"]]);
  assert.deepEqual(await deliveriesOf(), [["bia", "waiting"]]);
  assert.equal(sends().length, 0);
  openView("room:team");
  page.done = {};
  await advance(page);
  assert.deepEqual([existsSync(messagePath(id)), existsSync(join(folder, "done", id))], [false, true]);
  const view = load(files.conversationFile("room:team"));
  assert.deepEqual([view.items.map(({ kind, text }) => [kind, text]), view.outgoing], [[["mine", "look at this \ue000bia\ue001@bia\ue002"]], []]);
});

test("a room message without a name goes to the last bot that spoke, or to the first one", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  receiveInRoom("first");
  await advance(page);
  assert.deepEqual(await deliveriesOf(), [["ana", "waiting"]]);
  await query`insert into room_messages (room, sender, text, depth) values ('team', 'bia', 'hi', '1')`;
  receiveInRoom("second");
  await advance(page);
  assert.deepEqual(await deliveriesOf(), [["ana", "waiting"], ["bia", "waiting"]]);
});

test("a room message that was going out when Herdr closed is not posted again", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const id = receiveInRoom("hello", { state: "sending", sentAt: Date.now() - 61_000 });
  await endDoubt();
  assert.deepEqual([stateOf(id), await rooms.readMessages("team")], ["failed", []]);
});

test("a message to a room that is gone is marked as not sent", async () => {
  await turnedOn();
  const id = receiveInRoom("hello");
  await advance(pageNow());
  assert.equal(stateOf(id), "unsent");
});

test("a bot that starts to ask right before the send doesn't get the message", async () => {
  await turnedOn();
  const page = pageNow();
  const id = receive();
  const write = world.writeTextFile;
  world.writeTextFile = (path, text, expected) => {
    write(path, text, expected);
    if (text.includes('"sending"')) world.bots.ana = "blocked";
  };
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id)], [0, "waiting"]);
  world.bots.ana = "idle";
  world.writeTextFile = write;
  await advance(page);
  assert.deepEqual([sends().length, stateOf(id)], [1, "sent"]);
});

test("a message is not sent when the page is turned off right before it", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  const ids = [receive(), receiveInRoom("hello")];
  const write = world.writeTextFile;
  world.writeTextFile = (path, text, expected) => {
    write(path, text, expected);
    if (text.includes('"sending"')) writeFileSync(join(folder, "config.json"), JSON.stringify({ ...load("config.json"), enabled: false }));
  };
  await advance(page);
  world.writeTextFile = write;
  await advance(page);
  assert.deepEqual([sends().length, await rooms.readMessages("team"), ids.map(stateOf)], [0, [], ["unsent", "unsent"]]);
});

test("an open room says who works, who is offline, who needs the user and who didn't answer", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  await rooms.postMessage("team", "", "@everyone hi", 0, ["ana", "bia"]);
  world.bots = { ana: "blocked", bia: "offline" };
  openView("room:team");
  await advance(pageNow());
  assert.deepEqual(load(files.conversationFile("room:team")).activity.map(({ text }) => text), ["ana needs you. Open its conversation", "bia is offline. Start it on the Mac"]);
  assert.equal(load("state.json").rooms[0].needs, "ana needs you");
  await query`update room_deliveries set state = 'failed' where bot = 'bia'`;
  await advance(pageNow());
  assert.match(load(files.conversationFile("room:team")).activity.at(-1).text, /bia didn't answer/);
  await query`update room_deliveries set state = 'interrupted' where bot = 'bia'`;
  await rooms.announce();
  await advance(pageNow());
  assert.deepEqual(load(files.conversationFile("room:team")).activity.at(-1), { text: "bia was stopped before it answered. Try again on the Mac", alert: true });
  assert.equal(load("state.json").rooms[0].needs, "ana needs you");
  world.bots.ana = "idle";
  await query`update room_deliveries set state = 'stopped' where bot = 'ana'`;
  await rooms.announce();
  await advance(pageNow());
  assert.ok(!load("state.json").rooms[0].needs);
});

test("the board has the columns, the order and the notices of the app, and nothing else about a card", async () => {
  await turnedOn();
  await tasks.createTask({ title: "First", details: "secret details", bot: "ana" });
  await tasks.createTask({ title: "Second", details: "", bot: "bia" });
  await tasks.createTask({ title: "Big one", details: "", bot: "bia", is_epic: true });
  world.bots.bia = "blocked";
  await tasks.startTask((await tasks.readTasks()).find(({ title }) => title === "Second").id, "todo");
  openView("board:");
  await advance(pageNow());
  const { columns } = load(files.conversationFile("board:"));
  const board = new Board();
  board.tasks = await tasks.readTasks();
  assert.deepEqual(columns.slice(0, 5).map(({ id, cards }) => [id, cards.map((card) => card.id)]), board.groups().map(({ column, found }) => [column.id, found.map(({ task }) => task.id)]));
  assert.deepEqual(columns.map(({ label }) => label), ["Backlog", "To do", "Doing", "Needs you", "Done", "Epics"]);
  assert.deepEqual(columns[3].cards.map(({ title, bot, note, alert }) => [title, bot, note, alert]), [["Second", "bia", "bia needs you", true]]);
  assert.ok(!JSON.stringify(columns).includes("secret details"));
});

test("the order that the user gave to the cards is the order of the page", () => {
  const card = (id, position) => ({ id, position, title: String(id), bot: "ana", state: "todo", run_state: null, waits_for: [], time: "2026-01-01", is_epic: false });
  assert.deepEqual(boardFor([card(1, 3), card(2, 1), card(3, 2)]).columns[1].cards.map(({ id }) => id), [2, 3, 1]);
  assert.equal(groupsOf([]).length, 5);
});

test("an open card shows its details, Done when and answer, and one that is gone says so", async () => {
  await turnedOn();
  await tasks.createTask({ title: "First", details: "the details", bot: "ana", done_when: "it works" });
  const [{ id }] = await tasks.readTasks();
  await query`insert into task_runs (task, bot, state, comment, reply) values (${String(id)}, 'ana', 'answered', '', 'the reply')`;
  openView(`card:${id}`);
  await advance(pageNow());
  const card = load(files.conversationFile(`card:${id}`));
  assert.deepEqual([card.title, card.details, card.done_when, card.answer, card.column], ["First", "the details", "it works", "the reply", "To do"]);
  openView("card:999");
  await advance(pageNow());
  assert.deepEqual(load(files.conversationFile("card:999")), { missing: true });
});

test("a room message that the database refused is never tried again by itself", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  await query`create trigger refuse before insert on room_messages begin select raise(abort, 'refused'); end`;
  const id = receiveInRoom("hello");
  await advance(page);
  await query`drop trigger refuse`;
  await advance(page);
  assert.deepEqual([stateOf(id), await rooms.readMessages("team"), world.notified.length], ["failed", [], 1]);
});

test("a room that is not in the list is not copied", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  openView("room:other");
  await advance(pageNow());
  assert.equal(existsSync(join(folder, files.conversationFile("room:other"))), false);
});

test("the rooms and the board of the page follow the changes made in the app", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  openView("board:");
  await advance(page);
  await rooms.createRoom("second", ["ana", "bia"]);
  await tasks.createTask({ title: "New card", details: "", bot: "ana" });
  page.done = {};
  await advance(page);
  assert.deepEqual(load("state.json").rooms.map(({ name }) => name).sort(), ["second", "team"]);
  assert.deepEqual(load(files.conversationFile("board:")).columns[1].cards.map(({ title }) => title), ["New card"]);
});

test("a room that can't be read before the send keeps the message waiting", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  await advance(page);
  await query`alter table room_messages rename column text to hidden`;
  const id = receiveInRoom("hello");
  await advance(page);
  assert.deepEqual([stateOf(id), load(`messages/${id}.json`).sentAt, world.notified], ["waiting", undefined, []]);
  await query`alter table room_messages rename column hidden to text`;
  await advance(page);
  assert.deepEqual([stateOf(id), (await rooms.readMessages("team")).length], ["sent", 1]);
});

test("a message waits in a room without bots and is not touched", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  await query`delete from room_members`;
  const id = receiveInRoom("hello");
  const before = statSync(messagePath(id)).mtimeMs;
  await advance(page);
  assert.deepEqual([stateOf(id), statSync(messagePath(id)).mtimeMs], ["waiting", before]);
});

test("turning the page off and on again right before a send keeps the message from going", async () => {
  await turnedOn();
  await roomWith("ana", "bia");
  const page = pageNow();
  const ids = [receive(), receiveInRoom("hello")];
  const write = world.writeTextFile;
  world.writeTextFile = (path, text, expected) => {
    write(path, text, expected);
    if (text.includes('"sending"')) writeFileSync(join(folder, "config.json"), JSON.stringify({ ...load("config.json"), since: Date.now() + 1000 }));
  };
  await advance(page);
  world.writeTextFile = write;
  assert.deepEqual([sends().length, await rooms.readMessages("team"), ids.map((id) => load(`messages/${id}.json`).sentAt)], [0, [], [undefined, undefined]]);
});

test("a page that closes during a send doesn't leave the message going out for ever", async () => {
  await turnedOn();
  const id = receive();
  world.onHc = () => new Promise(() => {});
  await pageNow().follow({ spawn: (work) => void work() });
  for (let turn = 0; turn < 12000 && !sends().length; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  world.onHc = null;
  world.shared["bots.held"] = {};
  await advance(pageNow());
  assert.equal(stateOf(id), "sending");
  await inTwoMinutes(endDoubt);
  assert.deepEqual([stateOf(id), sends().length], ["failed", 1]);
});

test("another page leaves a send that is still going out alone, and checks at once one from before Herdr opened", async () => {
  await turnedOn();
  const going = receive({ state: "sending", sentAt: Date.now() });
  const before = receive({ bot: "bia", state: "sending", sentAt: beforeHerdrOpened });
  record("hello");
  const path = projectFolder(`${world.home}/botz/bia`);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "one.jsonl"), readFileSync(join(projectFolder(`${world.home}/botz/ana`), "one.jsonl"), "utf8"));
  await advance(pageNow());
  assert.deepEqual([existsSync(messagePath(going)), existsSync(messagePath(before))], [true, false]);
});

test("a page that sees an old send for the first time waits 90 seconds before it asks", async () => {
  await turnedOn();
  const id = receive({ state: "sending", sentAt: Date.now() });
  await inTwoMinutes(() => advance(pageNow()));
  assert.equal(stateOf(id), "sending");
});
