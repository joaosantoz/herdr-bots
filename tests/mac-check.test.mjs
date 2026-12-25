import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { CreateDialog } = await import(base + "create.js");
const { checkMac } = await import(base + "mac-check.js");
const { MacSettings } = await import(base + "mac-settings.js");
const { Preferences } = await import(base + "preferences.js");

const realPath = process.env.PATH;
const bin = () => `${world.home}/bin`;
const agent = (key, installed = true) => ({ key, name: key, installed, run: [key] });

function install(name, body = "exit 0") {
  rmSync(`${bin()}/${name}`, { force: true });
  writeFileSync(`${bin()}/${name}`, `#!/bin/sh\n${body}\n`);
  chmodSync(`${bin()}/${name}`, 0o755);
}

const remove = (name) => rmSync(`${bin()}/${name}`);
const signedIn = (value) => install("claude", `[ "$1 $2" = "auth status" ] && echo '{ "loggedIn": ${value}, "email": "someone@example.com" }'`);
const rowOf = async (id) => (await checkMac()).find((row) => row.id === id);
const statesOf = (rows) => Object.fromEntries(rows.map(({ id, state }) => [id, state]));

function spawning() {
  const works = [];
  const cx = { notify() {}, timer: { every() {} }, spawn: (work) => works.push(work(cx)) };
  return { cx, done: () => Promise.all(works) };
}

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(bin(), { recursive: true });
  mkdirSync(`${world.home}/botz`);
  for (const program of ["sh", "grep"]) symlinkSync(existsSync(`/bin/${program}`) ? `/bin/${program}` : `/usr/bin/${program}`, `${bin()}/${program}`);
  install("herdr-app", 'echo "herdr-app 0.1.21"');
  install("hc", 'echo "hc 0.1.23"');
  install("sqlite3", 'echo "3.43.2 2023-10-10 13:08:14"');
  install("perl", 'printf "5.34.1"');
  for (const program of ["osascript", "caffeinate", "ps", "bots", "devin", "droid"]) install(program, `touch "${world.home}/${program}-ran"`);
  install("git", `touch "${world.home}/git-ran"`);
  signedIn(true);
  process.env.PATH = bin();
  Object.assign(world, { usesProgram: true, shared: {}, bots: {}, hc: [], notified: [], props: { botsRoot: "~/botz" }, knownAgents: ["claude", "devin", "droid", "antigravity"].map((key) => agent(key)) });
});

after(() => {
  process.env.PATH = realPath;
  rmSync(world.home, { recursive: true, force: true });
});

test("with everything in place only the sign-in of Claude Code is known", async () => {
  const rows = await checkMac();
  assert.deepEqual(statesOf(rows), { "herdr-app": "ready", hc: "ready", sqlite3: "ready", perl: "ready", macos: "ready", bots: "ready", git: "ready", claude: "ready", devin: "unknown", droid: "unknown", antigravity: "unknown" });
  assert.equal(rows[0].detail, "Version 0.1.21");
  assert.doesNotMatch(JSON.stringify(rows), /someone@example/);
});

test("the check opens neither git nor an agent that doesn't tell its sign-in", async () => {
  await checkMac();
  for (const program of ["git", "devin", "droid", "bots", "osascript"]) assert.equal(existsSync(`${world.home}/${program}-ran`), false, program);
});

for (const [version, state, detail] of [["3.37.2", "missing", /3\.38 or later/], ["3.38.0", "partial", /skills and connectors.*3\.42/], ["3.41.9", "partial", /3\.42/], ["3.42.0", "ready", /Version 3\.42\.0/], ["4.0.0", "ready", /4\.0\.0/]]) {
  test(`sqlite3 ${version} is ${state}`, async () => {
    install("sqlite3", `echo "${version} 2022-01-01"`);
    const row = await rowOf("sqlite3");
    assert.equal(row.state, state);
    assert.match(row.detail, detail);
  });
}

test("each program that is missing says what stops and how to solve it", async () => {
  for (const [program, id, expected] of [
    ["herdr-app", "herdr-app", /install\.sh needs it/],
    ["hc", "hc", /bots command/],
    ["sqlite3", "sqlite3", /board, rooms and messages/],
    ["perl", "perl", /conversations/],
    ["osascript", "macos", /^osascript: the app can't show notifications\. They come/],
    ["bots", "bots", /install\.sh again/],
  ]) {
    remove(program);
    const row = await rowOf(id);
    assert.equal(row.state, "missing", program);
    assert.match(row.detail, expected);
    install(program, 'echo "9.9.9"');
  }
  remove("git");
  assert.equal((await rowOf("git")).state, "optional");
});

test("a program that fails or tells no version isn't called missing", async () => {
  for (const body of ["exit 1", "echo hello"]) {
    install("hc", body);
    assert.equal((await rowOf("hc")).state, "unknown", body);
  }
});

test("Claude Code without a sign-in is missing, and one that doesn't tell it is unknown", async () => {
  signedIn(false);
  assert.match((await rowOf("claude")).detail, /claude auth login/);
  for (const body of ["exit 1", 'echo "unknown command"', 'echo "{}"']) {
    install("claude", body);
    const row = await rowOf("claude");
    assert.equal(row.state, "unknown", body);
    assert.match(row.detail, /can't tell/);
  }
});

test("without any agent the check says that no bot can start, and one that was just installed is found", async () => {
  world.knownAgents = [agent("claude", false), agent("droid", false)];
  for (const program of ["claude", "droid"]) remove(program);
  const states = statesOf(await checkMac());
  assert.deepEqual([states.agents, states.claude, states.devin, states.droid], ["missing", "optional", "optional", "optional"]);
  assert.match((await rowOf("devin")).detail, /programs\.json/);
  install("droid");
  const after = statesOf(await checkMac());
  assert.deepEqual([after.agents, after.droid], [undefined, "unknown"]);
});

test("New bot finds an agent that was installed after the last search of Herdr", async () => {
  world.knownAgents = [agent("claude", false)];
  const open = async () => {
    const { cx, done } = spawning();
    const dialog = new CreateDialog();
    dialog.init(cx);
    await done();
    return dialog.forms.bot;
  };
  remove("claude");
  assert.equal((await open()).missing, "No agent is installed on this computer");
  install("claude");
  const form = await open();
  assert.deepEqual([form.missing, form.agent], [null, "claude"]);
});

test("the settings check only after a press, once at a time, and show the list", async () => {
  const { cx, done } = spawning();
  world.programs = [];
  const settings = new MacSettings();
  assert.doesNotMatch(texts(settings.render()).join("\n"), /Version/);
  assert.deepEqual(world.programs, []);
  remove("perl");
  press(settings.render(), "check-mac", cx);
  const asked = settings.checking;
  press(settings.render(), "check-mac", cx);
  await done();
  assert.equal(asked, true);
  assert.equal(world.programs.filter(([program]) => program === "sqlite3").length, 1);
  const shown = texts(settings.render()).join("\n");
  assert.match(shown, /1 thing is missing\./);
  assert.match(shown, /Check again/);
  assert.ok(find(settings.render(), "mac-perl"));
  install("perl", 'printf "5.34.1"');
  press(settings.render(), "check-mac", cx);
  await done();
  assert.match(texts(settings.render()).join("\n"), /Nothing that the app needs is missing\./);
  world.programs = null;
});

test("the settings have the check", () => {
  assert.ok(find(new Preferences().render(), "check-mac"));
});
