import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cleanUp, command, environment, folder, openTerminals, prepare, run, showLayout } from "./support/command.mjs";
const { world } = await import("herdr");
const source = "../mods/bots/";
const { query } = await import(source + "database.js");
const { MessageCourier } = await import(source + "message-courier.js");
const { followLastMessage } = await import(source + "messages.js");
const { readLastChange } = await import(source + "tasks.js");
const { pauseAll } = await import(source + "pause.js");

const edge = "─".repeat(60);
const box = (text = "") => ({ stdout: `${edge}\n❯ ${text}\n${edge}` });
const saved = () => query`select id, sender, receiver, text, state from bot_messages order by id`;
const sends = () => world.hc.filter(([name]) => name === "send").map((args) => args[4]);
let courier;

async function look() {
  followLastMessage((await readLastChange()).message);
  const work = [];
  const cx = { spawn: (start) => work.push(start(cx)) };
  courier.follow(cx);
  for (let index = 0; index < work.length; index += 1) await work[index];
}

const quickly = () => ({ PATH: `${folder()}/quick:${environment().PATH}` });

function message(args, more = {}, caller = "planner") {
  openTerminals(caller);
  return run(["message", ...args], more);
}

async function delivered(args, more, caller) {
  const answer = message(args, more, caller);
  let isOver = false;
  answer.then(() => (isOver = true));
  while (!isOver) {
    await look();
    await new Promise((done) => setTimeout(done, 50));
  }
  return answer;
}

async function refused(result, text) {
  assert.deepEqual([result.code, result.stdout, result.stderr], [1, "", `${text}\n`]);
  assert.deepEqual(await saved(), []);
}

beforeEach(async () => {
  await prepare();
  Object.assign(world, { paint: () => box(), answerHc: null, failedHc: null });
  courier = new MessageCourier(() => false);
  mkdirSync(`${folder()}/quick`);
  writeFileSync(`${folder()}/quick/sleep`, `#!/bin/sh\necho slept >> "${folder()}/slept"\n`);
  chmodSync(`${folder()}/quick/sleep`, 0o755);
});

afterEach(() => Object.assign(world, { paint: null, answerHc: null, failedHc: null }));

after(cleanUp);

test("a message to several bots goes out once to each one, and the command says it", async () => {
  const result = await delivered(["writer,reviewer,writer", "Look at #1"]);
  assert.deepEqual([result.code, result.stderr, result.stdout.trim().split("\n").toSorted()], [0, "", ["Delivered to reviewer.", "Delivered to writer."]]);
  assert.equal(sends().length, 2);
  assert.match(sends()[0], /^<hc from="t-planner planner" message="\d">Look at #1<\/hc>$/);
});

test("the text can come from the standard input, with quotes and lines", async () => {
  openTerminals("planner");
  await pauseAll();
  const text = "It's \"one\"; $HOME `ls`\n\n  two\\n";
  const child = spawn("/bin/sh", [command, "message", "writer"], { env: environment(), stdio: ["pipe", "ignore", "ignore"] });
  child.stdin.end(text);
  await new Promise((done) => child.on("close", done));
  assert.equal((await saved())[0].text, text);
});

test("the command says why a message waits, and it goes out by itself later", async () => {
  world.paint = () => box("half a word");
  const result = await delivered(["writer", "Hello"]);
  assert.deepEqual([result.code, result.stdout], [0, "Saved as message 1 to writer. It waits: writer has text not sent in its terminal. It goes out by itself.\n"]);
  assert.match((await message(["list"])).stdout, /^Message 1 to writer, written at .*\. It waits: writer has text not sent in its terminal\.\n {2}Hello\n$/);
  assert.equal((await message(["list"], {}, "reviewer")).stdout, "All your messages went out.\n");
});

test("the command says that a message waits for a text box that the user has to look at", async () => {
  world.shared["bots.stoppedBoxes"] = { writer: "t-writer" };
  const { stdout } = await delivered(["writer", "Hello"]);
  assert.match(stdout, /It waits: a message that the user stopped may be in the text box of writer, until the user says that the box is clean\./);
});

for (const [wait, reason] of [["folder", "the app can't check the folder of writer"], ["database", "the app can't read its database"], ["retry", "writer stopped with a temporary error. It goes out one minute after the error"], ["error", "writer stopped with an error that a message does not solve, such as a usage limit"]]) {
  test(`the command says that a message waits because ${reason}`, async () => {
    await query`insert into bot_messages (sender, receiver, text, wait) values ('planner', 'writer', 'Hello', ${wait})`;
    assert.ok((await message(["list"])).stdout.includes(`It waits: ${reason}.`));
  });
}

test("while everything is paused the command answers at once", async () => {
  await pauseAll();
  const result = await message(["writer", "Hello"], quickly());
  assert.equal(existsSync(`${folder()}/slept`), false);
  assert.deepEqual([result.code, result.stdout], [0, "Saved as message 1 to writer. It waits: everything is paused. It goes out after the user continues.\n"]);
});

test("when nobody delivers, the command says it with its own exit code and keeps the message", async () => {
  const result = await message(["writer", "Hello"], quickly());
  assert.equal(existsSync(`${folder()}/slept`), true);
  assert.deepEqual([result.code, result.stdout], [3, "Saved as message 1 to writer, but nobody delivers now. If it can't wait, run bots message cancel 1, and then use hc send.\n"]);
  assert.equal((await saved())[0].state, "waiting");
});

test("in another layout the command doesn't wait to say that nobody delivers", async () => {
  showLayout("code");
  const result = await message(["writer", "Hello"], quickly());
  assert.equal(result.code, 3);
  assert.match(result.stdout, /nobody delivers now\. Herdr is in another layout now\. Messages go out only when the user opens the bots layout\./);
  assert.equal((await run(["message", "list"])).stdout.includes("Message 1 to writer"), true);
  assert.equal(existsSync(`${folder()}/slept`), false);
});

test("the list says since when nobody delivers", async () => {
  await query`insert into bot_messages (sender, receiver, text, looked_at) values ('planner', 'writer', 'Hello', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-40 seconds'))`;
  assert.match((await message(["list"])).stdout, /^Nobody delivers messages since \d\d:\d\d:\d\d\./);
  await query`update bot_messages set looked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-10 seconds')`;
  assert.doesNotMatch((await message(["list"])).stdout, /Nobody delivers/);
});

test("a message that was cancelled never goes out, and only its sender cancels it", async () => {
  await message(["writer", "Hello"], quickly());
  const other = await message(["cancel", "1"], {}, "reviewer");
  assert.deepEqual([other.code, other.stderr], [1, "You have no message 1.\n"]);
  assert.deepEqual([(await message(["cancel", "1"])).stdout, (await message(["cancel", "1"])).stdout], ["Message 1 was cancelled. It will not go out.\n", "Message 1 was already cancelled.\n"]);
  await look();
  assert.deepEqual([sends(), (await saved())[0].state], [[], "cancelled"]);
});

for (const [state, text] of [["sending", "is going out now"], ["sent", "was already delivered"], ["doubt", "may have arrived or not"]]) {
  test(`a message that is ${state} can't be cancelled`, async () => {
    await query`insert into bot_messages (sender, receiver, text, state) values ('planner', 'writer', 'Hello', ${state})`;
    const result = await message(["cancel", "1"]);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(text));
    assert.equal((await saved())[0].state, state);
  });
}

test("the name has to be exact, and one wrong name sends nothing to anyone", async () => {
  await refused(await message(["writer,Reviewer", "Hello"]), "There is no bot named Reviewer. Nothing was sent to anyone.");
  await refused(await message(["planner", "Hello"]), "You can't send a message to yourself. Nothing was sent to anyone.");
  assert.equal((await message(["writer,,reviewer", "Hello"])).code, 2);
});

test("a bot is also found by the name that the user gave it, with the same capitals", async () => {
  await query`insert into bot_names (name, bot, state) values ('Ana', 'writer', 'current'), ('old', 'writer', 'old'), ('me', 'planner', 'current')`;
  await refused(await message(["ana", "Hello"]), "There is no bot named ana. Nothing was sent to anyone.");
  await refused(await message(["me", "Hello"]), "You can't send a message to yourself. Nothing was sent to anyone.");
  assert.equal((await delivered(["Ana", "Hello"])).stdout, "Delivered to Ana.\n");
  assert.equal((await delivered(["old", "Hello"])).stdout, "Delivered to Ana.\n");
  assert.deepEqual((await saved()).map(({ receiver }) => receiver), ["writer", "writer"]);
});

test("a given name that is the folder of another bot is not used, as in the app", async () => {
  await query`insert into bot_names (name, bot, state) values ('Reviewer', 'writer', 'current')`;
  await refused(await message(["Reviewer", "Hello"]), "There is no bot named Reviewer. Nothing was sent to anyone.");
  assert.equal((await delivered(["writer", "Hello"])).stdout, "Delivered to writer.\n");
});

test("a sender whose name would break the mark of the message is refused", async () => {
  for (const name of ['a"b', "a<b", "a>b"]) {
    mkdirSync(`${world.home}/botz/${name}`);
    openTerminals("planner", { name, cwd: `${world.home}/botz/${name}` });
    const list = JSON.stringify({ terminals: [{ address: "t-planner", name, cwd: `${world.home}/botz/${name}`, state: "live" }] });
    writeFileSync(`${folder()}/ls.json`, list);
    await refused(await run(["message", "writer", "Hello"]), "The name of your folder has quotes or < >, which can't go in a message. Nothing was sent.");
  }
});

test("a terminal that is not of a bot can't send, list or cancel", async () => {
  const text = "Only a bot can use bots message, from its own terminal, and this one was not recognized. Nothing was sent. Use hc send.";
  for (const args of [["writer", "Hello"], ["list"], ["cancel", "1"]]) await refused(await message(args, {}, null), text);
});

test("a text that is empty, too long or has control characters is refused", async () => {
  assert.equal((await message(["writer", " \n"])).code, 2);
  assert.equal((await message(["writer", "Hello", "you"])).code, 2);
  await refused(await message(["writer", "a\u001b[201~b"]), "The message has control characters. Use only text, tabs and line breaks. Nothing was changed.");
  await refused(await message(["writer", "a".repeat(50001)]), "The message has more than 50000 characters. Nothing was changed.");
});

test("a long text with accents and emoji is accepted wherever they fall, also with 50,000 characters, and broken bytes are refused", async () => {
  const texts = ["ç", "€", "🙂"].flatMap((sign) => [1020, 1021, 1022, 1023, 1024].map((before) => `${"a".repeat(before)}${sign}${"é".repeat(1500)}${sign}`));
  const all = [...texts, "ã".repeat(50000)];
  const answers = await Promise.all(all.map((text) => message(["writer", text], quickly())));
  assert.deepEqual(answers.filter(({ stdout }) => !stdout.startsWith("Saved as message ")).map(({ code, stderr }) => ({ code, stderr })), []);
  assert.deepEqual((await saved()).map(({ text }) => text).toSorted(), all.toSorted());
  await query`delete from bot_messages`;
  for (const bytes of ["\\303\\050", "\\355\\240\\200", "\\364\\220\\200\\200", "\\342\\202"]) {
    openTerminals("planner");
    const result = await run(["-c", `exec "$0" message writer "$(printf '${"a".repeat(1023)}${bytes}')"`, command], {}, []);
    assert.deepEqual([result.code, result.stderr], [1, "The message is not valid UTF-8 text. Nothing was changed.\n"], bytes);
  }
  assert.deepEqual(await saved(), []);
});

for (const program of ["od", "tr"]) {
  test(`when ${program} fails, no message is saved without its text, its sender or its receiver, and the command says that it failed`, async () => {
    const path = quickly().PATH;
    const calls = `${folder()}/calls`;
    writeFileSync(`${folder()}/quick/${program}`, `#!/bin/sh\necho >> "${calls}-$TURN"\n[ "$(wc -l < "${calls}-$TURN")" -ne "$TURN" ] || exit 1\nexec /usr/bin/${program} "$@"\n`);
    chmodSync(`${folder()}/quick/${program}`, 0o755);
    const send = (turn) => message(["writer", `Text ${turn}`], { PATH: path, TURN: String(turn) });
    await send(0);
    const turns = Array.from({ length: readFileSync(`${calls}-0`, "utf8").length }, (_, index) => index + 1);
    const answers = await Promise.all(turns.map(send));
    const rows = (await saved()).filter(({ text }) => text !== "Text 0");
    const accepted = turns.filter((turn) => [0, 3].includes(answers[turn - 1].code));
    assert.deepEqual(rows.map(({ sender, receiver, text }) => [sender, receiver, text]).toSorted(), rows.map(({ text }) => ["planner", "writer", text]).toSorted());
    assert.deepEqual(accepted.filter((turn) => !rows.some(({ text }) => text === `Text ${turn}`)), []);
    assert.ok(answers.some(({ stderr }) => stderr.startsWith("Couldn't save the message: ")));
  });
}

test("a send that fails doesn't say that it was delivered", async () => {
  world.failedHc = "send";
  assert.equal((await delivered(["writer", "Hello"])).stdout, "Message 1 to writer had a problem. You receive a message about it.\n");
});
