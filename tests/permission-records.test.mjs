import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";

const { world } = await import("herdr");
const { parseQuestion } = await import("../mods/bots/question.js");
const { prove } = await import("../mods/bots/whole-request.js");
const { followHook, keepRequestRecords } = await import("../mods/bots/message-hook.js");
const { recordHook, recordsFolder, removeRecordsBefore } = await import("../mods/bots/permission-records.js");
const { RoomCourier } = await import("../mods/bots/courier.js");

const folder = () => `${world.home}/botz/editor`;
const project = () => `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
const records = () => recordsFolder(folder());
const settings = () => `${folder()}/.claude/settings.local.json`;
const bot = () => ({ name: "editor", agent: "claude", folder: folder(), address: "t-editor" });
const command = "echo start && rm -rf work";
const screen = (text = command) => ["─".repeat(80), " Bash command", "╌".repeat(40), ` ${text}`, "╌".repeat(40), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " esc to cancel"].join("\n");
const proof = (text) => prove(bot(), parseQuestion(screen(text)));
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const line = (content) => appendFileSync(`${project()}/s.jsonl`, `${JSON.stringify(content)}\n`);
const asked = (input, id = "one") => line({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input }] }, timestamp: ago(1) });
const answered = (id, seconds) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, timestamp: ago(seconds) });
const script = new URL("../mods/bots/request-record.pl", import.meta.url).pathname;
const payload = (input, session = "s1") => JSON.stringify({ session_id: session, tool_name: "Bash", tool_input: input });
const hook = (text) => spawnSync("perl", [script, String(process.pid), records()], { input: text, encoding: "utf8" });
const record = (input = { command }, session = "s1") => hook(payload(input, session));
const kept = () => (existsSync(records()) ? readdirSync(records()) : []);

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(folder(), { recursive: true });
  mkdirSync(project(), { recursive: true });
  mkdirSync(`${world.home}/.claude/sessions`, { recursive: true });
  writeFileSync(`${world.home}/.claude/sessions/${process.pid}.json`, JSON.stringify({ sessionId: "s1" }));
  Object.assign(world, { sleep: async () => ({ code: 0, stdout: "", stderr: "" }), shared: { "bots.agents": { editor: "claude" } }, bots: { editor: "idle" }, props: { botsRoot: "~/botz" }, notified: [], pids: { editor: process.pid }, writeTextFile: (path, text) => writeFileSync(path, text) });
});
after(() => rmSync(world.home, { recursive: true, force: true, maxRetries: 5 }));

test("the hook writes the whole request where only the user reads, and prints nothing", () => {
  const run = record();
  assert.deepEqual([run.status, run.stdout, run.stderr], [0, "", ""]);
  const [name, ...others] = kept();
  assert.ok(name.endsWith(".json") && !others.length);
  assert.equal(statSync(records()).mode & 0o777, 0o700);
  assert.equal(statSync(`${records()}/${name}`).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(`${records()}/${name}`, "utf8")).tool_input, { command });
  assert.equal(hook("x".repeat(2_000_001)).status, 0);
  assert.equal(kept().length, 1);
});

test("a request that the file doesn't have yet has its buttons, from the record", async () => {
  assert.equal((await proof()).proof, "partial");
  assert.equal((await proof()).isMissing, true);
  record();
  const found = await proof();
  assert.equal(found.proof, "whole");
  assert.match(found.ids[0], /^record:/);
  assert.equal((await proof("echo start && rm -rf other")).proof, "partial");
});

test("a request that is cut has no buttons, with a record too", async () => {
  record();
  assert.equal((await proof("echo start && rm -rf")).proof, "partial");
});

test("once the file has the line, the request counts once", async () => {
  record();
  asked({ command });
  assert.equal((await proof()).ids.length, 1);
});

test("a record ends when the same request is answered after it, and not before it or with other fields", async () => {
  asked({ command }, "old");
  answered("old", 60);
  record();
  assert.equal((await proof()).proof, "whole");
  asked({ command, run_in_background: true }, "other");
  answered("other", -1);
  await proof();
  assert.equal(kept().length, 1);
  asked({ command }, "new");
  answered("new", -1);
  assert.equal((await proof()).proof, "partial");
  assert.equal(kept().length, 0);
});

test("a record of another session, or of a process that ended, proves nothing and is removed", async () => {
  record({ command }, "before-clear");
  const gone = spawnSync("true").pid;
  writeFileSync(`${records()}/${Date.now()}-${gone}-1.json`, payload({ command }));
  writeFileSync(`${world.home}/.claude/sessions/${gone}.json`, JSON.stringify({ sessionId: "s1" }));
  assert.equal((await proof()).proof, "partial");
  assert.equal(kept().length, 0);
});

test("while a record of the bot can't be read there are no buttons, also with an older one that fits", async () => {
  record();
  writeFileSync(`${records()}/${Date.now()}-${process.pid}-1.json`, '{"session_id":"s1","tool_na');
  assert.equal((await proof()).proof, "partial");
  assert.equal(kept().length, 2);
});

test("an unreadable record of another process, or a temporary one, changes nothing", async () => {
  record();
  writeFileSync(`${records()}/${Date.now()}-1-1.json`, "{");
  writeFileSync(`${records()}/${Date.now()}-${process.pid}-2.tmp`, payload({ command: "echo start && rm -rf other" }));
  assert.equal((await proof()).proof, "whole");
  assert.equal((await proof("echo start && rm -rf other")).proof, "partial");
});

test("with the setting off no record is read, and the card is as before", async () => {
  record();
  world.shared["bots.requestRecords"] = false;
  const found = await proof();
  assert.deepEqual([found.proof, found.isMissing], ["partial", undefined]);
});

test("an answer from before a record doesn't end it, also when an older record makes the app look back", async () => {
  record({ command: "other" });
  await new Promise((done) => setTimeout(done, 20));
  asked({ command }, "old");
  answered("old", 0);
  await new Promise((done) => setTimeout(done, 20));
  record();
  assert.equal((await proof()).proof, "whole");
});

for (const [name, answer] of [
  ["a time inside another object", (at) => ({ type: "user", extra: { timestamp: "2000-01-01T00:00:00Z" }, message: { content: [{ type: "tool_result", tool_use_id: "new" }] }, timestamp: at })],
  ["no time at all", () => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "new" }] } })],
]) {
  test(`a record ends with an answer that has ${name}`, async () => {
    record();
    asked({ command }, "new");
    line(answer(ago(-1)));
    assert.equal((await proof()).proof, "partial");
    assert.equal(kept().length, 0);
  });
}

test("a record ends with its answer also when the line has the message last and two tools, one answered", async () => {
  record();
  line({ type: "assistant", timestamp: ago(1), message: { content: [{ type: "tool_use", id: "new", name: "Bash", input: { command } }, { type: "tool_use", id: "open", name: "Bash", input: { command: "ls" } }] } });
  answered("new", -1);
  assert.equal((await proof()).proof, "partial");
  assert.equal(kept().length, 0);
});

for (const [name, second] of [["sandbox off", { dangerouslyDisableSandbox: true }], ["in the background", { run_in_background: true }], ["another line break", { command: "echo start &&\nrm -rf work" }]]) {
  test(`two open requests that differ only in ${name} have no buttons`, async () => {
    record();
    record({ command, ...second });
    assert.equal((await proof()).proof, "partial");
  });

  test(`a line and a record that differ only in ${name} have no buttons`, async () => {
    asked({ command });
    record({ command, ...second });
    assert.equal((await proof()).proof, "partial");
  });
}

test("the same request twice keeps its buttons", async () => {
  record();
  record();
  assert.equal((await proof()).proof, "whole");
});

test("only what is older than the answer is removed", async () => {
  record();
  await removeRecordsBefore([folder()], Date.now() - 60000);
  assert.equal(kept().length, 1);
  await removeRecordsBefore([folder()], Date.now() + 1000);
  assert.equal(kept().length, 0);
});

test("the app removes old records of a bot that doesn't wait, also one that it never saw waiting", async (context) => {
  let later = 0;
  const now = Date.now;
  context.mock.method(Date, "now", () => now() + later);
  const jobs = [];
  const courier = new RoomCourier();
  const tick = async (seconds = 0) => {
    later += seconds * 1000;
    courier.followRecords({ spawn: (work) => jobs.push(work()) });
    await Promise.all(jobs);
  };
  await tick();
  record();
  await tick(2);
  assert.equal(kept().length, 1);
  await tick(6);
  assert.equal(kept().length, 0);
  world.bots.editor = "blocked";
  record();
  await tick(30);
  assert.equal(kept().length, 1);
  world.bots.editor = "working";
  await tick(1);
  assert.equal(kept().length, 1);
  await tick(6);
  assert.equal(kept().length, 0);
});

test("records of a bot that isn't there any more are removed", async () => {
  const gone = recordsFolder(`${world.home}/botz/gone`);
  mkdirSync(gone, { recursive: true });
  writeFileSync(`${gone}/1-1-1.json`, payload({ command }));
  record();
  const jobs = [];
  new RoomCourier().followRecords({ spawn: (work) => jobs.push(work()) });
  await Promise.all(jobs);
  assert.equal(readdirSync(gone).length, 0);
  assert.equal(kept().length, 1);
});

test("a record of another Claude Code in the folder of the bot proves nothing", async () => {
  record();
  world.pids = { editor: 1 };
  assert.equal((await proof()).proof, "partial");
  world.pids = { editor: process.pid };
  assert.equal((await proof()).proof, "whole");
});

test("the request keeps its name when the file gets the line", async () => {
  record();
  const { ids } = await proof();
  asked({ command });
  assert.deepEqual((await proof()).ids, ids);
});

test("the hook is added beside the settings of the user, and can be turned off", async () => {
  const mine = { permissions: { allow: ["Bash(ls:*)"] }, hooks: { PermissionRequest: [{ hooks: [{ type: "command", command: "mine.sh" }] }] } };
  mkdirSync(`${folder()}/.claude`);
  writeFileSync(settings(), JSON.stringify(mine));
  await followHook(bot());
  const added = JSON.parse(readFileSync(settings(), "utf8"));
  assert.deepEqual(added.permissions, mine.permissions);
  assert.deepEqual(added.hooks.PermissionRequest, [...mine.hooks.PermissionRequest, { hooks: [recordHook(folder())] }]);
  assert.equal(added.hooks.PermissionRequest[1].hooks[0].timeout, 2);
  assert.ok(recordHook(folder()).command.includes(records()));
  await keepRequestRecords(false);
  assert.deepEqual(JSON.parse(readFileSync(settings(), "utf8")).hooks.PermissionRequest, mine.hooks.PermissionRequest);
});

test("a card without the request keeps trying, and gets its buttons without a click", async (context) => {
  const { Questions } = await import("../mods/bots/questions.js");
  const jobs = [];
  const cx = { notify() {}, spawn: (work) => jobs.push(work(cx)), timer: { every() {}, after() {} } };
  const settle = async () => {
    while (jobs.length) await jobs.shift();
  };
  let later = 0;
  const now = Date.now;
  context.mock.method(Date, "now", () => now() + later);
  world.bots.editor = "blocked";
  Object.assign(world, { hc: [], answerHc: (args) => (args[0] === "read" ? { stdout: JSON.stringify({ text: screen() }) } : null) });
  const questions = new Questions();
  const waiting = { ...bot(), status: "blocked" };
  const shown = () => questions.follow(waiting, cx);
  shown();
  await settle();
  assert.deepEqual([shown().isMissing, shown().isReady], [true, false]);
  record();
  later += 3000;
  const entry = questions.entries.get("editor");
  await questions.readAgain(waiting, entry, cx);
  await settle();
  assert.deepEqual([shown().isMissing, entry.proof], [false, "whole"]);
});
