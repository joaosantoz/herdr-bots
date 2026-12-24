import "./support/register.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { noticeBetween, keepDelivered, keepFirstReading, readChange } = await import("../mods/bots/agents-file.js");
const { followHook, tellInAnyMessage } = await import("../mods/bots/message-hook.js");
const { query } = await import("../mods/bots/database.js");
const { readBot } = await import("../mods/bots/team.js");
const { Preferences } = await import("../mods/bots/preferences.js");
const { press } = await import("./support/gpui.mjs");

const source = new URL("../mods/bots/", import.meta.url).pathname;
const folder = () => `${world.home}/botz/editor`;
const settingsPath = () => `${folder()}/.claude/settings.local.json`;
const installed = () => `${world.home}/.config/herdr-app/mods/bots`;
const saved = () => JSON.parse(readFileSync(settingsPath(), "utf8"));
const command = () => saved().hooks.UserPromptSubmit.at(-1).hooks[0].command;
const put = (text, time = new Date(Date.now() + 60000)) => {
  writeFileSync(`${folder()}/AGENTS.md`, text);
  utimesSync(`${folder()}/AGENTS.md`, time, time);
};
const save = (value) => {
  mkdirSync(`${folder()}/.claude`, { recursive: true });
  writeFileSync(settingsPath(), typeof value === "string" ? value : JSON.stringify(value));
};
const row = async () => (await query`select * from read_instructions where bot = 'editor'`)[0];
const first = "# editor\n\n- Be kind.\n- Be short.\n";
const second = `${first}- Answer in English.\n`;
const permission = { permissions: { allow: ["Bash(ls)"] } };
let sessions = [];

function session() {
  const child = spawn("sh", ["-c", 'while IFS= read -r line; do printf "%s" "$line" | sh -c "$HOOK"; printf "\\n<%s>\\n" "$?"; done'], {
    env: { ...process.env, HOOK: command(), PATH: `${world.home}/programs:${process.env.PATH}`, HC_TERMINAL_ID: "t7" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  sessions.push(child);
  return child;
}

const say = (child, prompt = "hello", more = {}) =>
  new Promise((resolve) => {
    let output = "";
    const read = (data) => {
      output += data;
      const end = output.match(/\n<(\d+)>\n$/);
      if (!end) return;
      child.stdout.off("data", read);
      resolve({ code: Number(end[1]), text: output.slice(0, end.index) });
    };
    child.stdout.on("data", read);
    child.stdin.write(`${JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "one", prompt, ...more })}\n`);
  });

const terminalIs = (state) => writeFileSync(`${world.home}/terminal.json`, JSON.stringify(state));

async function running() {
  const child = session();
  world.pids = { editor: child.pid };
  terminalIs({ name: "editor", cwd: folder(), foreground: { pid: child.pid } });
  await keepFirstReading(readBot("editor"));
  return child;
}

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(folder(), { recursive: true });
  mkdirSync(`${world.home}/programs`);
  mkdirSync(installed(), { recursive: true });
  cpSync(`${source}changed-instructions.pl`, `${installed()}/changed-instructions.pl`);
  writeFileSync(`${world.home}/programs/hc`, `#!/bin/sh\necho used >> '${world.home}/hc.log'\ncat '${world.home}/terminal.json'\n`);
  chmodSync(`${world.home}/programs/hc`, 0o755);
  Object.assign(world, {
    shared: { "bots.agents": { editor: "claude" } },
    bots: { editor: "idle" },
    pids: {},
    notified: [],
    writeTextFile: (path, text, expected) => {
      const now = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (now !== expected) throw new Error("stale");
      writeFileSync(path, text);
    },
  });
  put(first, new Date(Date.now() - 3600000));
  await query`select 1`;
  await followHook(readBot("editor"));
});
afterEach(() => sessions.splice(0).forEach((child) => child.kill()));

test("a change goes with the next message, once, in the words of today", async () => {
  const bot = await running();
  assert.deepEqual(await say(bot), { code: 0, text: "" });
  put(second);
  const { text } = await say(bot);
  assert.equal(text, noticeBetween(first, second));
  assert.match(text, /New lines:\n> - Answer in English\.$/);
  assert.equal((await say(bot)).text, "");
  assert.equal(await readChange(readBot("editor")), null);
  put(first);
  assert.match((await say(bot)).text, /Removed lines:\n> - Answer in English\.$/);
});

test("without a change, it doesn't write and doesn't ask for the terminal", async () => {
  const bot = await running();
  const before = readFileSync(`${world.home}/botz/bots.db`);
  await say(bot);
  assert.deepEqual(readFileSync(`${world.home}/botz/bots.db`), before);
  assert.equal(existsSync(`${world.home}/hc.log`), false);
});

test("a card or a room message that carries the change is not repeated", async () => {
  const bot = await running();
  put(second);
  const change = await readChange(readBot("editor"));
  for (const marker of ["[task #9] Fix it", "[room one #4]"]) {
    assert.equal((await say(bot, `${marker}\n\n${change.notice}\n\nmore`)).text, "");
    assert.equal((await say(bot, `\n\n<pasted_content id="1a">\n${marker}\n\n${change.notice}\n\nmore\n</pasted_content>`)).text, "");
  }
  await keepDelivered(readBot("editor"), change, "task-9");
  assert.equal((await say(bot)).text, "");
});

test("a card without the change, and a user who quotes the notice, receive it", async () => {
  const bot = await running();
  put(second);
  assert.match((await say(bot, "[task #9] Fix it\n\nThe door.")).text, /New lines:/);
  put(first);
  assert.match((await say(bot, `Look:\n\n${noticeBetween(first, second)}`)).text, /Removed lines:/);
});

test("a change that goes after the one of a card has its own delivery", async () => {
  const bot = await running();
  put(second);
  await keepDelivered(readBot("editor"), await readChange(readBot("editor")), "task-9");
  put(`${second}- Third.\n`);
  await say(bot);
  assert.equal((await row()).delivery, "message one");
  assert.equal((await row()).previous, second.trim());
});

const conversation = () => `${world.home}/conversation.jsonl`;
const lines = (...entries) => writeFileSync(conversation(), entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
const interrupt = (child, session = "one") => say(child, "", { hook_event_name: "Interrupt", session_id: session, transcript_path: conversation() });
const reply = { type: "assistant", message: { content: [] } };
const told = (content) => ({ type: "attachment", attachment: { type: "hook_success", content } });

test("a message stopped before the answer gives the change back, once", async () => {
  const bot = await running();
  put(second);
  const { text } = await say(bot);
  lines(reply, { type: "user" }, told(text), { type: "user", pad: "x".repeat(2_500_000) }, { ...reply, isSidechain: true });
  assert.deepEqual(await interrupt(bot), { code: 0, text: "" });
  assert.equal((await say(bot)).text, text);
  assert.equal((await say(bot)).text, "");
});

test("a message that never reached the conversation gives the change back", async () => {
  const bot = await running();
  put(second);
  const { text } = await say(bot);
  lines(reply);
  await interrupt(bot);
  assert.equal((await say(bot)).text, text);
});

test("a stop after an answer, or in another conversation, gives nothing back", async () => {
  const bot = await running();
  put(second);
  const { text } = await say(bot);
  lines(told(text));
  await interrupt(bot, "two");
  lines(told(text), reply, { type: "user" });
  await interrupt(bot);
  assert.equal((await row()).delivery, null);
  assert.equal((await say(bot)).text, "");
});

test("a slow database can't keep a change without giving it", async () => {
  const bot = await running();
  put(second);
  writeFileSync(`${world.home}/programs/sqlite3`, `#!/bin/sh\nsleep 0.6\nexec /usr/bin/sqlite3 "$@"\n`);
  chmodSync(`${world.home}/programs/sqlite3`, 0o755);
  const slow = await say(bot);
  rmSync(`${world.home}/programs/sqlite3`);
  const next = await say(bot);
  assert.equal([slow.text, next.text].filter((text) => text.includes("New lines:")).length, 1);
});

test("another session in the same folder receives nothing and takes nothing", async () => {
  const bot = await running();
  put(second);
  const other = session();
  assert.deepEqual(await say(other), { code: 0, text: "" });
  assert.match((await say(bot)).text, /New lines:/);
});

test("a session is the bot only in the terminal with its name and folder, and in front of it", async () => {
  const bot = session();
  put(second);
  const right = { name: "editor", cwd: folder(), foreground: { pid: bot.pid } };
  for (const wrong of [{ name: "other" }, { cwd: "/tmp" }, { foreground: { pid: 1 } }, { foreground: null }]) {
    terminalIs({ ...right, ...wrong });
    assert.equal((await say(bot)).text, "");
    assert.equal(await row(), undefined);
  }
  terminalIs(right);
  assert.match((await say(bot)).text, /^Your AGENTS\.md changed after you read it\. Read it again before you answer/);
  assert.equal((await say(bot)).text, "");
});

test("a bot that has just started gets no notice, also before the app looked at it", async () => {
  const bot = session();
  terminalIs({ name: "editor", cwd: folder(), foreground: { pid: bot.pid } });
  assert.equal((await say(bot)).text, "");
  assert.equal((await row()).text, first.trim());
});

test("more than 2,000 characters, or changes far apart in a long file, ask to read it again", async () => {
  const bot = await running();
  put(`${first}${"x".repeat(1999)}\n`);
  assert.match((await say(bot)).text, /New lines:/);
  put(`${first}${"y".repeat(2001)}\n`);
  assert.match((await say(bot)).text, /Read it again before you answer/);
  const long = (start) => `${start}\n${Array.from({ length: 400 }, (_, index) => `line ${index}`).join("\n")}\n${start}\n`;
  put(long("a"));
  await say(bot);
  put(long("b"));
  assert.match((await say(bot)).text, /Read it again before you answer/);
});

test("two messages at the same time deliver the change once", async () => {
  const bot = await running();
  put(second);
  const shell = `for i in 1 2 3 4 5 6; do printf '%s' '{"prompt":"x"}' | perl '${installed()}/changed-instructions.pl' ${bot.pid} '${folder()}' & done; wait`;
  assert.equal(execFileSync("sh", ["-c", shell]).toString().split("New lines:").length, 2);
});

const failures = {
  "a missing script": () => rmSync(installed(), { recursive: true }),
  "a cut script": () => writeFileSync(`${installed()}/changed-instructions.pl`, "use strict; my $x = "),
  "a script that ends with 2": () => writeFileSync(`${installed()}/changed-instructions.pl`, "exit 2;"),
  "a slow script": () => writeFileSync(`${installed()}/changed-instructions.pl`, "alarm 1; sleep 20;"),
  "a missing database": () => rmSync(`${world.home}/botz/bots.db`),
  "a missing AGENTS.md": () => rmSync(`${folder()}/AGENTS.md`),
  "a larger AGENTS.md": () => put("x".repeat(100_001)),
};
for (const [name, breakIt] of Object.entries(failures)) {
  test(`${name}: the message goes, with nothing more`, async () => {
    const bot = await running();
    put(second);
    breakIt();
    assert.deepEqual(await say(bot), { code: 0, text: "" });
  });
}

test("a busy database: the message goes, and the change goes with the next one", async () => {
  const bot = await running();
  put(second);
  const busy = spawn("sqlite3", [`${world.home}/botz/bots.db`], { stdio: ["pipe", "pipe", "ignore"] });
  busy.stdin.write("begin exclusive;\nselect 'ready';\n");
  await new Promise((resolve) => busy.stdout.once("data", resolve));
  assert.deepEqual(await say(bot), { code: 0, text: "" });
  busy.stdin.end("commit;\n");
  await new Promise((resolve) => busy.once("close", resolve));
  assert.match((await say(bot)).text, /New lines:/);
});

test("the hook joins what is there, and only when it is missing or different", async () => {
  const theirs = { hooks: [{ type: "command", command: "echo mine" }] };
  save({ ...permission, hooks: { UserPromptSubmit: [theirs], Stop: [theirs] } });
  let writes = 0;
  const write = world.writeTextFile;
  world.writeTextFile = (...given) => {
    writes += 1;
    return write(...given);
  };
  await followHook(readBot("editor"));
  await followHook(readBot("editor"));
  assert.equal(writes, 1);
  assert.deepEqual(saved().permissions, permission.permissions);
  assert.deepEqual(saved().hooks.Stop, [theirs]);
  assert.deepEqual(saved().hooks.UserPromptSubmit[0], theirs);
  assert.equal(saved().hooks.Interrupt.length, 1);
  const right = saved();
  const old = structuredClone(right);
  old.hooks.UserPromptSubmit[1].hooks[0].timeout = 60;
  save(old);
  await followHook(readBot("editor"));
  assert.deepEqual(saved(), right);
});

test("turning it off keeps a permission that came later, and turning it on brings it back", async () => {
  save({ ...saved(), ...permission });
  await tellInAnyMessage(false);
  assert.deepEqual(saved(), permission);
  await followHook(readBot("editor"));
  assert.deepEqual(saved(), permission);
  await tellInAnyMessage(true);
  assert.match(command(), /changed-instructions\.pl/);
});

test("the buttons in Settings take the hook out and bring it back", async () => {
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after() {} } };
  const preferences = new Preferences();
  preferences.init(cx);
  await press(preferences.render(cx), "any-message-off", cx);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(existsSync(settingsPath()), false);
  await press(preferences.render(cx), "any-message-on", cx);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.match(command(), /changed-instructions\.pl/);
});

test("turning it off removes the file that only had the hook, and another agent has no hook", async () => {
  await tellInAnyMessage(false);
  assert.equal(existsSync(settingsPath()), false);
  await tellInAnyMessage(true);
  world.shared["bots.agents"] = { editor: "devin" };
  await followHook(readBot("editor"));
  assert.equal(existsSync(settingsPath()), false);
});

test("a permission saved in the middle of the change is kept", async () => {
  save({});
  const write = world.writeTextFile;
  world.writeTextFile = (path, text, expected) => {
    world.writeTextFile = write;
    save(permission);
    return write(path, text, expected);
  };
  await followHook(readBot("editor"));
  assert.deepEqual(saved().permissions, permission.permissions);
  assert.match(command(), /changed-instructions\.pl/);
  assert.deepEqual(world.notified, []);
});

test("a broken file without the hook is not a problem while it is off, and a deleted folder stays deleted", async () => {
  await tellInAnyMessage(false);
  save("{ broken");
  await followHook(readBot("editor"));
  assert.deepEqual(world.notified, []);
  rmSync(folder(), { recursive: true });
  await tellInAnyMessage(true);
  assert.equal(existsSync(folder()), false);
});

test("off and on in a hurry ends on, with the hook", async () => {
  for (let time = 0; time < 10; time += 1) {
    await Promise.all([tellInAnyMessage(false), tellInAnyMessage(true)]);
    assert.match(command(), /changed-instructions\.pl/);
  }
});

test("settings that can't be read stay as they are, and the user is told", async () => {
  for (const text of ["{ broken", "[]", '{"hooks":[]}', '{"hooks":{"UserPromptSubmit":{}}}']) {
    world.notified = [];
    save(text);
    await followHook(readBot("editor"));
    assert.equal(readFileSync(settingsPath(), "utf8"), text);
    assert.equal(world.notified.length, 1);
  }
});

test("a folder with a quote and a space in its path works", () => {
  const strange = `${world.home}/it's here`;
  mkdirSync(strange);
  const result = spawnSync("sh", ["-c", command().replaceAll(`'${folder()}'`, `'${strange.replaceAll("'", "'\\''")}'`)], { input: "{}" });
  assert.equal(result.status, 0);
});
