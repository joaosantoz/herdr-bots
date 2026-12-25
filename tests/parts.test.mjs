import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { partsOf, readTimes, testFiles } from "./support/parts.mjs";

const program = fileURLToPath(new URL("./support/parts.mjs", import.meta.url));
const printed = (part) => execFileSync(process.execPath, [program, part], { encoding: "utf8", stdio: "pipe" }).trim().split("\n");

const workflow = readFileSync(new URL("../.github/workflows/tests.yml", import.meta.url), "utf8");
const jobs = Object.fromEntries(workflow.split(/^jobs:$/m)[1].split(/^ {2}(?=\w+:$)/m).slice(1).map((job) => [job.match(/^\w+/)[0], job]));
const partsOfPullRequest = [...JSON.parse(jobs.linux.match(/part: (\[.*\])/)[1]), "macos"];

test("a pull request runs its parts, main runs every file on macOS, and the last check waits for all of them", () => {
  assert.match(jobs.linux, /if: github\.event_name == 'pull_request'[\s\S]*runs-on: ubuntu[\s\S]*run\.sh --part=\$\{\{ matrix\.part \}\} /);
  assert.match(jobs.macos, /runs-on: macos[\s\S]*run\.sh \$\{\{ github\.event_name == 'pull_request' && '--part=macos' \|\| '' \}\} /);
  assert.doesNotMatch(jobs.macos, /^ {4}if:/m);
  assert.match(jobs.result, /needs: \[linux, macos\]\n {4}if: always\(\)/);
  assert.match(jobs.result, /test "\$MACOS" = success\n/);
  assert.match(jobs.result, /test "\$LINUX" = "\$\{\{ github\.event_name == 'pull_request' && 'success' \|\| 'skipped' \}\}"/);
});

test("the parts have every test file, once", () => {
  const files = partsOfPullRequest.flatMap(printed);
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
