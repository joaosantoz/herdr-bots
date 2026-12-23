import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const { exec, world } = await import("herdr");
const { query, readFrom } = await import("../mods/bots/database.js");

mkdirSync(`${world.home}/botz`, { recursive: true });
world.props = { botsRoot: "~/botz" };
after(() => rmSync(world.home, { recursive: true, force: true }));

const path = `${world.home}/botz/bots.db`;
const clean = () => ["", "-journal", "-wal", "-shm"].forEach((end) => rmSync(`${path}${end}`, { force: true }));
beforeEach(clean);

const ways = { "inside Node": false, "with the sqlite3 program": true };

function testBoth(name, work) {
  for (const [way, usesProgram] of Object.entries(ways)) {
    test(`${name}, ${way}`, async () => {
      world.usesProgram = usesProgram;
      await work();
    });
  }
}

testBoth("a statement that fails undoes the whole transaction", async () => {
  await query`create table things (name text unique)`;
  await query`insert into things (name) values ('one')`;
  await assert.rejects(
    query`
      begin immediate;
      insert into things (name) values ('two');
      insert into things (name) values ('one');
      insert into things (name) values ('three');
      commit;`,
    /UNIQUE/,
  );
  assert.deepEqual(await query`select name from things`, [{ name: "one" }]);
});

testBoth("a transaction that ends keeps all its changes", async () => {
  await query`begin immediate; insert into bots (name, agent) values ('editor', 'devin'); insert into bots (name, agent) values ('writer', 'claude'); commit`;
  await query`begin immediate; delete from bots; rollback`;
  assert.deepEqual(await query`select * from bots order by name`, [{ name: "editor", agent: "devin" }, { name: "writer", agent: "claude" }]);
});

testBoth("a value with special characters stays whole", async () => {
  for (const text of ["one;\ncommit;\r\n.quit\n-- two;", "", "'\"\\\t\u0001", "ação 🚀 漢字", "%25 $(id) `x`"]) {
    await query`insert or replace into bots (name, agent) values ('editor', ${text})`;
    assert.deepEqual(await query`select agent, length(agent) as size from bots`, [{ agent: text, size: [...text].length }]);
  }
});

testBoth("a new database has the tables, and an old one gets what is missing and keeps what it had", async () => {
  await exec("sqlite3", ["-json", path, "create table bots (name text primary key, agent text not null)", "insert into bots values ('editor', 'devin')"]);
  const tables = () => query`select count(*) as count from sqlite_master where name in ('bots', 'team_notes', 'delivery_pauses', 'card_places')`;
  assert.deepEqual(await readFrom(path)`select count(*) as count from sqlite_master where name = 'team_notes'`, [{ count: 0 }]);
  assert.deepEqual(await tables(), [{ count: 4 }]);
  assert.deepEqual(await query`select * from bots`, [{ name: "editor", agent: "devin" }]);
  clean();
  assert.deepEqual(await tables(), [{ count: 4 }]);
});

testBoth("a wrong query, a folder that doesn't exist and a change in a database only for reading fail", async () => {
  await query`select 1`;
  await assert.rejects(query`selec 1`, /syntax error/);
  await assert.rejects(query`select * from absent`, /no such table/);
  await assert.rejects(readFrom(`${world.home}/nothing/x.db`)`select 1`, /unable to open/);
  await assert.rejects(readFrom(path)`delete from bots`, /readonly/);
  assert.equal(existsSync(`${world.home}/nothing`), false);
});

testBoth("a query waits for another program that changes the database, and gives up if it takes long", async () => {
  await query`select 1`;
  const other = spawn("sqlite3", [path]);
  const ended = new Promise((resolve) => other.on("close", resolve));
  const locked = new Promise((resolve) => other.stdout.once("data", resolve));
  other.stdin.write("begin exclusive; select 'locked';\n");
  await locked;
  const waiting = query`insert into bots (name, agent) values ('editor', 'devin')`;
  setTimeout(() => other.stdin.write("commit;\n"), 300);
  await waiting;
  other.stdin.write("begin exclusive; select 'again';\n");
  await new Promise((resolve) => other.stdout.once("data", resolve));
  await assert.rejects(query`delete from bots`, /locked/);
  other.stdin.end();
  await ended;
  assert.deepEqual(await query`select name from bots`, [{ name: "editor" }]);
});

const table = "create table things (name text unique, size real)";
const first = "insert into things values ('one', 1.0)";
const again = "insert into things values ('one', 2)";
const queries = {
  "each kind of value": ["select 1 as one, 1.5 as half, 1.0 as whole, 1e20 as big, 9007199254740993 as long, null as empty, 0.1 + 0.2 as sum, 1 / 3.0 as third"],
  "text": [`select 'a"\\' || char(10, 9, 1, 233, 128640) as text, cast(x'610062' as text) as cut, cast(x'ff41' as text) as wrong, '' as blank`],
  "bytes": ["select x'0041ff' as bytes"],
  "names of columns": [`select 1 as "a b", 2, count(*), 'x' as "é""q" from (select 1)`],
  "JSON": ["select json_object('a', json_array(1, 'b', null)) as object, '{\"a\":[1]}' ->> '$.a[0]' as inside"],
  "no row": [table, "select * from things"],
  "many rows": ["with recursive numbers(n) as (select 1 union all select n + 1 from numbers where n < 300) select n, n * 1.5 as more from numbers"],
  "a comment and an empty statement": [" -- one\nselect 1 as a; -- two", "", " ; "],
  "words in double quotes": ['select "words" as text'],
  "a foreign key without its row": ["create table owners (id integer primary key)", "create table pets (owner integer references owners (id))", "insert into pets values (5)", "select * from pets"],
  "dates": ["select strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-02T03:04:05.678Z') as time, julianday('2026-01-02') as day"],
  "windows and returning": [table, first, "insert into things values ('two', 5) returning name, size", "select name, row_number() over (order by size desc) as line from things"],
  "an error stops the next statements": [table, first, again, "select 5 as never"],
  "an error goes on inside the same text": [table, first, `${again}; select 5 as value`, "select 6 as never"],
  "a wrong text stops at once": ["select 4 as value; selec 1; select 5 as never", "select 6 as never"],
  "a trigger that refuses": [table, "create trigger no before insert on things begin select raise(abort, 'not here'); end", first],
  "a commit without a beginning": ["commit"],
};

for (const [name, statements] of Object.entries(queries)) {
  test(`Node and the sqlite3 program give the same answer: ${name}`, async () => {
    const answers = [];
    for (const usesProgram of [false, true]) {
      world.usesProgram = usesProgram;
      answers.push(await exec("sqlite3", ["-json", "-cmd", ".timeout 2000", ":memory:", ...statements]));
    }
    const [inside, program] = answers.map(({ code, stdout, stderr }) => ({
      code,
      results: stdout.split(/(?<=\])\n(?=\[|$)/).filter(Boolean).map((text) => JSON.parse(text)),
      problems: stderr.split("\n").filter((line) => /^(Parse e|E)rror/.test(line)).map((line) => line.replace(/^.*?rror[^:]*: /, "")),
    }));
    assert.deepEqual(inside, program);
  });
}

test("what the SQLite of Node doesn't do like the program goes to the program", async () => {
  world.usesProgram = false;
  writeFileSync(`${world.home}/botz/note.txt`, "one\ntwo");
  const [found] = await query`select 'editor' regexp ${"^ed"} as matches, cast(readfile(${`${world.home}/botz/note.txt`}) as text) as text`;
  assert.deepEqual(found, { matches: 1, text: "one\ntwo" });
  assert.deepEqual(await query`select value from generate_series(1, 2)`, [{ value: 1 }, { value: 2 }]);
});

testBoth("JSON from a subquery stays JSON inside other JSON when it is in json()", async () => {
  const [{ data }] = await query`select json_object('list', json((select json_group_array(value) from json_each('[1,2]'))), 'nothing', json((select json_object('a', 1) where 0))) as data`;
  assert.deepEqual(JSON.parse(data), { list: [1, 2], nothing: null });
});

test("an option of sqlite3 that the tests don't know is refused", async () => {
  world.usesProgram = false;
  await assert.rejects(exec("sqlite3", ["-csv", ":memory:", "select 1"]), /doesn't know -csv/);
});
