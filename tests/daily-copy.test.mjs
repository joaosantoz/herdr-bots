import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { card, cleanUp, cx, prepare } from "./support/command.mjs";
const { appHome, world } = await import("herdr");
const t = await import("../mods/bots/tasks.js");
const { DailyCopy } = await import("../mods/bots/daily-copy.js");

const program = fileURLToPath(new URL("../mods/bots/daily-copy.pl", import.meta.url));
const folder = () => `${appHome()}/bots-backups`;
const database = () => `${world.home}/botz/bots.db`;
const files = () => readdirSync(folder()).filter((name) => ![".lock", ".told"].includes(name)).sort();
const inFolder = (name) => `${folder()}/${name}`;

const run = (command, args, options = {}) => new Promise((resolve) => {
  execFile(command, args, options, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
});
const copy = (day, kept = 7, options = {}) => run("perl", [program, database(), folder(), day, String(kept)], options);
const sqlite = async (path, sql) => (await run("sqlite3", [path, sql])).stdout.trim();

function fakeSqlite(script) {
  const programs = `${world.home}/programs`;
  mkdirSync(programs, { recursive: true });
  writeFileSync(`${programs}/sqlite3`, `#!/bin/sh\n${script}\n`);
  chmodSync(`${programs}/sqlite3`, 0o755);
  return { env: { ...process.env, PATH: `${programs}:${process.env.PATH}` } };
}

beforeEach(async () => {
  await prepare();
  world.usesProgram = true;
  mkdirSync(`${appHome()}/mods/bots`, { recursive: true });
  copyFileSync(program, `${appHome()}/mods/bots/daily-copy.pl`);
  await card({ title: "Kept" });
});
after(() => {
  world.usesProgram = false;
  cleanUp();
});

test("the copy opens, has the cards, and only its owner can read it", async () => {
  assert.deepEqual(await copy("2026-12-24"), { code: 0, stdout: "done", stderr: "" });
  assert.deepEqual(files(), ["bots-2026-12-24.db"]);
  assert.equal(await sqlite(inFolder("bots-2026-12-24.db"), "select title from tasks"), "Kept");
  assert.equal(await sqlite(inFolder("bots-2026-12-24.db"), "pragma integrity_check"), "ok");
  assert.deepEqual([statSync(inFolder("bots-2026-12-24.db")).mode & 0o777, statSync(folder()).mode & 0o777], [0o600, 0o700]);
  assert.equal(await sqlite(database(), "select title from tasks"), "Kept");
});

test("a second run of the same day changes nothing", async () => {
  await copy("2026-12-24");
  await card({ title: "Later" });
  assert.equal((await copy("2026-12-24")).stdout, "done");
  assert.equal(await sqlite(inFolder("bots-2026-12-24.db"), "select count(*) from tasks"), "1");
});

async function older(day, { cards = 0, messages = 0, bots = 0 } = {}) {
  mkdirSync(folder(), { recursive: true });
  await sqlite(inFolder(`bots-${day}.db`), Object.entries({ tasks: cards, room_messages: messages, bot_messages: 0, bots }).map(([table, count]) => `create table ${table} (id); with recursive n(i) as (select 1 union all select i + 1 from n where i < ${count}) insert into ${table} select i from n where ${count} > 0;`).join(""));
}

test("it keeps the last 7 and deletes only its own older copies", async () => {
  const old = ["10", "11", "12", "13", "14", "15", "16", "17"];
  await Promise.all(old.map((day) => older(`2026-12-${day}`)));
  const others = ["bots-2026-12-01.db.txt", "my-bots-2026-12-01.db", "bots-before.db", "bots-2026-1-1.db"];
  others.forEach((name) => writeFileSync(inFolder(name), "x"));
  symlinkSync(database(), inFolder("bots-2026-12-02.db"));
  mkdirSync(inFolder("bots-2026-12-03.db"));
  assert.equal((await copy("2026-12-24")).stdout, "done");
  assert.deepEqual(files(), [...others, "bots-2026-12-02.db", "bots-2026-12-03.db", ...old.slice(2).map((day) => `bots-2026-12-${day}.db`), "bots-2026-12-24.db"].sort());
  assert.ok(existsSync(database()));
});

test("copies with a date after today, from a clock that had gone ahead, delete none", async () => {
  await Promise.all(["2026-12-22", "2026-12-23", "2027-01-01", "2027-01-02"].map((day) => older(day)));
  assert.equal((await copy("2026-12-24", 2)).stdout, "done\nbots-2027-01-02.db has a date after today");
  assert.equal(files().length, 5);
});

for (const [kind, add, remove] of [
  ["cards", "insert into tasks (title, details, bot, state) values ('More', '', 'writer', 'todo')", "delete from tasks"],
  ["messages", "insert into bot_messages (sender, receiver, text) values ('writer', 'planner', 'Hello')", "delete from bot_messages"],
  ["bots", "insert into bots select 'bot' || (count(*) + 1), 'claude' from bots", "delete from bots"],
]) {
  test(`with far fewer ${kind} than an older copy, none is deleted, and each drop is told once`, async () => {
    const fill = async (count) => sqlite(database(), [remove, ...Array(count).fill(add)].join(";"));
    const told = (from, to, day) => `done\nbots.db has far less than bots-2026-12-${day}.db: ${kind} from ${from} to ${to}. It can be on purpose, such as after you delete a large room`;
    await older("2026-12-10", { [kind]: 10 });
    await older("2026-12-11", { [kind]: 10 });
    await fill(7);
    assert.equal((await copy("2026-12-12", 1)).stdout, told(10, 7, 11));
    assert.equal((await copy("2026-12-13", 1)).stdout, "done");
    await fill(2);
    assert.equal((await copy("2026-12-14", 1)).stdout, told(7, 2, 13));
    assert.equal((await copy("2026-12-15", 1)).stdout, "done");
    assert.equal(files().length, 6);
    await fill(8);
    assert.equal((await copy("2026-12-16", 1)).stdout, "done");
    assert.deepEqual(files(), ["bots-2026-12-16.db"]);
    assert.equal(existsSync(inFolder(".told")), false);
  });
}

test("a folder or a link with the name of the day is refused, and none is deleted", async () => {
  await older("2026-12-22");
  await older("2026-12-23");
  mkdirSync(inFolder("bots-2026-12-24.db"));
  symlinkSync(inFolder("bots-2026-12-23.db"), inFolder("bots-2026-12-25.db"));
  for (const day of ["2026-12-24", "2026-12-25"]) {
    const failed = await copy(day, 1);
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /is in the way of the copy of today/);
  }
  assert.equal(files().length, 4);
});

test("an older copy that can't be read deletes none", async () => {
  await older("2026-12-20");
  await older("2026-12-22");
  writeFileSync(inFolder("bots-2026-12-21.db"), "not a database, only a text that is long enough to be read as one".repeat(20));
  assert.equal((await copy("2026-12-24", 1)).stdout, "done\nCouldn't read bots-2026-12-21.db");
  assert.equal(files().length, 4);
});

test("a copy with fewer cards, messages or bots than bots.db is refused, and none is deleted", async () => {
  await older("2026-12-22");
  await older("2026-12-23");
  await sqlite(database(), "insert into bot_messages (sender, receiver, text) values ('writer', 'planner', 'Hello'); insert or ignore into bots values ('writer', 'claude')");
  const good = files();
  for (const [table, kind] of [["tasks", "cards"], ["bot_messages", "messages"], ["bots", "bots"]]) {
    const failed = await copy("2026-12-24", 1, fakeSqlite(`PATH=/usr/bin:/bin; sqlite3 "$@" || exit 1; case "$*" in *.backup*) sqlite3 unfinished.db 'delete from ${table}' ;; esac`));
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, new RegExp(`^The copy has 0 ${kind}, and bots.db had \\d+\n$`));
    assert.deepEqual(files().filter((name) => name !== "unfinished.db"), good);
  }
});

test("a copy that fails keeps the good ones and leaves no copy of the day", async () => {
  await Promise.all(["20", "21", "22", "23"].map((day) => older(`2026-12-${day}`)));
  const good = files();
  const real = "PATH=/usr/bin:/bin exec sqlite3 \"$@\"";
  const failures = [
    ["echo 'database or disk is full'; exit 1", /database or disk is full/],
    [`case "$*" in *.backup*) echo 'database is locked'; exit 1 ;; *) ${real} ;; esac`, /database is locked/],
    [`case "$*" in *integrity*) echo 'row 3 missing' ;; *) ${real} ;; esac`, /The copy is damaged: row 3 missing/],
    [`case "$*" in *.backup*) echo x > unfinished.db ;; *) ${real} ;; esac`, /not a database|malformed/],
    ["kill -9 $$", /sqlite3 stopped before the end/],
  ];
  for (const [script, reason] of failures) {
    const failed = await copy("2026-12-24", 2, fakeSqlite(script));
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, reason);
    assert.deepEqual(files().filter((name) => name !== "unfinished.db"), good);
  }
  assert.equal((await copy("2026-12-24")).stdout, "done");
  assert.ok(!files().includes("unfinished.db"));
});

test("without space for the whole file, the real sqlite3 fails and the good copies stay", async () => {
  await copy("2026-12-23");
  await sqlite(database(), "create table filler as with recursive n(i) as (select 1 union all select i + 1 from n where i < 2000) select i, randomblob(1000) as data from n");
  const failed = await run("sh", ["-c", 'ulimit -f 600; exec perl "$@"', "sh", program, database(), folder(), "2026-12-24", "1"]);
  assert.equal(failed.code, 1);
  assert.ok(files().includes("bots-2026-12-23.db") && !files().includes("bots-2026-12-24.db"));
});

test("with two apps open, only one makes the copy", async () => {
  const options = fakeSqlite("echo \"$*\" >> calls; sleep 1; exec /usr/bin/env -i PATH=/usr/bin:/bin sqlite3 \"$@\"");
  const results = await Promise.all([copy("2026-12-24", 7, options), copy("2026-12-24", 7, options)]);
  assert.deepEqual(results.map(({ stdout }) => stdout).sort(), ["busy", "done"]);
  assert.equal(await run("sh", ["-c", "grep -c backup calls | tr -d '\\n'"], { cwd: folder() }).then(({ stdout }) => stdout), "1");
});

test("the copy is whole while another program writes", async () => {
  await sqlite(database(), "create table pairs (a integer, b integer); insert into pairs values (0, 0)");
  const writer = spawn("sh", ["-c", `i=0; while :; do i=$((i + 1)); sqlite3 "$1" ".timeout 5000" "begin immediate; update pairs set a = $i; update pairs set b = $i; commit"; done`, "sh", database()], { detached: true, stdio: "ignore" });
  try {
    assert.equal((await copy("2026-12-24")).stdout, "done");
  } finally {
    process.kill(-writer.pid, "SIGKILL");
  }
  assert.equal(await sqlite(inFolder("bots-2026-12-24.db"), "select count(*) from pairs where a = b"), "1");
});

test("nothing is written through a link, with a wrong day or without a database", async () => {
  mkdirSync(`${world.home}/elsewhere`);
  mkdirSync(appHome(), { recursive: true });
  symlinkSync(`${world.home}/elsewhere`, folder());
  assert.equal((await copy("2026-12-24")).code, 1);
  assert.deepEqual(readdirSync(`${world.home}/elsewhere`), []);
  assert.equal((await copy("../../x")).code, 1);
  assert.deepEqual(await run("perl", [program, `${world.home}/none.db`, `${world.home}/new`, "2026-12-24", "7"]), { code: 0, stdout: "", stderr: "" });
  assert.equal(existsSync(`${world.home}/new`), false);
});

test("the app copies once a day, warns once and tries again", async () => {
  const timers = [];
  const copies = new DailyCopy();
  copies.init({ ...cx, timer: { every: (_time, look) => timers.push(look) } });
  assert.equal(timers.length, 1);
  const runs = () => world.programs.filter(([name]) => name === "perl").length;
  world.programs = [];
  writeFileSync(folder(), "in the way");
  await copies.follow();
  await copies.follow();
  assert.equal(runs(), 1);
  copies.nextTry = 0;
  await copies.follow();
  assert.deepEqual([runs(), world.notified.length], [2, 1]);
  assert.match(world.notified[0].body, /^Couldn't open .*\. The app tries again every 30 minutes$/);
  await run("rm", [folder()]);
  copies.nextTry = 0;
  await copies.follow();
  await copies.follow();
  assert.equal(runs(), 3);
  assert.equal(files().length, 1);
  await run("rm", [inFolder(files()[0])]);
  await older("2020-01-01", { cards: 9 });
  copies.copied = "2020-01-01";
  await copies.follow();
  await copies.follow();
  assert.equal(runs(), 4);
  assert.equal(world.notified.length, 2);
  assert.match(world.notified[1].body, /^bots\.db has far less than bots-2020-01-01\.db: cards from 9 to 1\. It can be on purpose, .* The app deletes no copy in .* until you delete the ones that cause this$/);
  assert.equal(copies.warned, false);
  world.programs = null;
});

const steps = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8").match(/To go back to a copy[^]*?```sh\n([^]*?)```/)[1];

test("when a step to go back fails, the current file is not lost", async () => {
  const { env } = fakeSqlite("exit 1");
  const saved = `${world.home}/.config/herdr-app/bots-backups`;
  mkdirSync(saved, { recursive: true });
  const goBack = () => run("sh", ["-c", steps.replace("sleep 15", "sleep 0")], { env: { ...env, HOME: world.home } });
  const failed = async (left) => {
    assert.notEqual((await goBack()).code, 0);
    assert.equal(existsSync(database()), left);
    await run("sh", ["-c", 'rm -rf "$1"/bots-before-*', "sh", `${world.home}/.config/herdr-app`]);
  };
  await failed(true);
  await run("perl", [program, database(), saved, "2026-12-24", "7"]);
  await card({ title: "After the copy" });
  writeFileSync(`${world.home}/programs/mv`, "#!/bin/sh\nexit 1\n");
  chmodSync(`${world.home}/programs/mv`, 0o755);
  await failed(true);
  assert.equal(await sqlite(database(), "select count(*) from tasks"), "2");
  writeFileSync(`${database()}-journal`, "left");
  writeFileSync(`${world.home}/programs/mv`, "#!/bin/sh\ncase \"$1\" in *-journal) exit 1 ;; *) exec /bin/mv \"$@\" ;; esac\n");
  await failed(false);
});

test("the steps of the README go back to a copy, with a cut write beside the database and a bot that keeps writing", async () => {
  assert.match(steps, /sleep 15\n/);
  const saved = `${world.home}/.config/herdr-app/bots-backups`;
  mkdirSync(saved, { recursive: true });
  await sqlite(database(), "create table written (id integer); create table filler as with recursive n(i) as (select 1 union all select i + 1 from n where i < 3000) select i, 'old' as text, zeroblob(500) as data from n");
  await run("perl", [program, database(), saved, "2026-12-24", "7"]);
  await card({ title: "After the copy" });
  await sqlite(database(), "update filler set text = 'new'");
  await run("sh", ["-c", `(echo "pragma cache_size = 5; begin; update filler set text = 'cut', data = randomblob(500);"; sleep 1; echo ".shell kill -9 \\$PPID") | sqlite3 "$1"`, "sh", database()]);
  assert.ok(statSync(`${database()}-journal`).size > 100000);
  writeFileSync(`${database()}-wal`, "left");
  writeFileSync(`${database()}-shm`, "left");
  const writer = spawn("sh", ["-c", `sleep 1; while :; do if [ -f "$1" ]; then echo wrote >> "$2"; sqlite3 "$1" ".timeout 2000" "insert into written values (1)"; else echo refused >> "$2"; fi; sleep 0.1; done`, "sh", database(), `${world.home}/writes`], { detached: true, stdio: "ignore" });
  try {
    const result = await run("sh", ["-c", steps.replace("sleep 15", "sleep 3")], { env: { ...process.env, HOME: world.home } });
    assert.deepEqual([result.code, result.stderr], [0, ""]);
  } finally {
    process.kill(-writer.pid, "SIGKILL");
  }
  assert.match(readFileSync(`${world.home}/writes`, "utf8"), /^refused/);
  assert.equal(await sqlite(database(), "pragma integrity_check"), "ok");
  assert.equal(await sqlite(database(), "select group_concat(distinct text) from filler"), "old");
  assert.deepEqual((await t.readTasks()).map(({ title }) => title), ["Kept"]);
  await card({ title: "After the return" });
  assert.equal(await sqlite(database(), "select count(*) from tasks"), "2");
  const before = `${world.home}/.config/herdr-app/${readdirSync(`${world.home}/.config/herdr-app`).find((name) => name.startsWith("bots-before-"))}`;
  assert.deepEqual(readdirSync(before).sort(), ["bots.db", "bots.db-journal", "bots.db-shm", "bots.db-wal"]);
  await run("rm", [`${before}/bots.db-wal`, `${before}/bots.db-shm`]);
  assert.equal(await sqlite(`${before}/bots.db`, "select group_concat(distinct text) from filler"), "new");
  assert.equal(await sqlite(`${before}/bots.db`, "select count(*) from tasks"), "2");
});
