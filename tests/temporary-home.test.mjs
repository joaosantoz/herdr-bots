import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
const { world } = await import("herdr");

test("the home of the tests is temporary and can't be changed", () => {
  const { home } = world;
  assert.ok(home.startsWith(join(realpathSync(tmpdir()), "herdr-bots-")) && home !== homedir());
  assert.throws(() => {
    world.home = "/somewhere";
  }, TypeError);
  assert.throws(() => Object.assign(world, { home: "/somewhere" }), TypeError);
  assert.equal(world.home, home);
});
test("a process that tries to change it deletes only its own folder", () => {
  const other = mkdtempSync(join(realpathSync(tmpdir()), "not-the-home-"));
  writeFileSync(`${other}/keep`, "x");
  const script = `
    await import(${JSON.stringify(new URL("./support/register.mjs", import.meta.url).href)});
    const { world } = await import("herdr");
    try { world.home = ${JSON.stringify(other)}; } catch {}
    console.log(world.home);`;
  const own = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }).trim();
  assert.ok(existsSync(`${other}/keep`));
  assert.ok(own !== other && !existsSync(own));
  rmSync(other, { recursive: true });
});
