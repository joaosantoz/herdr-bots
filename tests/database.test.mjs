import "./support/register.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
const { world } = await import("herdr");
const { query } = await import("../mods/bots/database.js");

mkdirSync(`${world.home}/botz`, { recursive: true });
world.props = { botsRoot: "~/botz" };
after(() => rmSync(world.home, { recursive: true, force: true }));

test("a statement that fails undoes the whole transaction", async () => {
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
test("a value with semicolons and line breaks stays whole", async () => {
  const text = "one;\ncommit;\r\n.quit\n-- two;";
  assert.deepEqual(await query`select ${text} as text`, [{ text }]);
});
