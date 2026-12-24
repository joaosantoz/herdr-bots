import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { partsOf, readTimes, testFiles } from "./support/parts.mjs";

const program = fileURLToPath(new URL("./support/parts.mjs", import.meta.url));
const printed = (part) => execFileSync(process.execPath, [program, part], { encoding: "utf8", stdio: "pipe" }).trim().split("\n");

test("the parts have every test file, once", () => {
  const files = [1, 2, 3, 4].flatMap((number) => printed(`${number}/4`));
  assert.deepEqual(files.toSorted(), testFiles().map((name) => `tests/${name}`));
  assert.ok(files.includes("tests/parts.test.mjs"));
});

test("a file without a time still runs, and one that is gone is left out", () => {
  const parts = partsOf(["a", "b", "new"], new Map([["a", 3], ["b", 1], ["gone", 9]]), 2);
  assert.deepEqual(parts.flat().toSorted(), ["a", "b", "new"]);
});

test("the slow files are in different parts", () => {
  assert.deepEqual(partsOf(["a", "b", "c", "d"], new Map([["a", 9], ["b", 8], ["c", 2], ["d", 1]]), 2), [["a", "d"], ["b", "c"]]);
});

test("the saved times are numbers", () => {
  assert.ok([...readTimes().values()].every((time) => time >= 0));
});

test("a part that doesn't exist is an error", () => {
  for (const part of ["0/4", "5/4", "", "x"]) assert.throws(() => printed(part), /Say the part as 1\/4/);
});
