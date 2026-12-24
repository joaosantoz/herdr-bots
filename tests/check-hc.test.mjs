import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { listed, shown } from "./support/hc-shapes.mjs";

const folder = mkdtempSync(join(tmpdir(), "herdr-bots-hc-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const script = new URL("check-hc.mjs", import.meta.url).pathname;
const terminal = { address: "secret-address", name: "secret-name", cwd: "/secret", state: "live", created_ms: 1, pid: 1 };

function checkAgainst(ls, get, answer = { terminals: [ls] }) {
  writeFileSync(`${folder}/ls.json`, JSON.stringify(answer));
  writeFileSync(`${folder}/get.json`, JSON.stringify(get));
  writeFileSync(`${folder}/hc`, `#!/bin/sh\necho "$1" >> "${folder}/asked"\ncat "${folder}/$1.json"\n`);
  chmodSync(`${folder}/hc`, 0o755);
  return spawnSync(process.execPath, [script], { env: { PATH: `${folder}:/usr/bin:/bin` }, encoding: "utf8" });
}

test("the check passes with the same fields, and only asks ls and get", () => {
  const { status, stdout } = checkAgainst(listed(terminal), shown(terminal));
  assert.equal(status, 0, stdout);
  assert.deepEqual([...new Set(readFileSync(`${folder}/asked`, "utf8").trim().split("\n"))], ["ls", "get"]);
});

test("a field of the fake that the real hc doesn't have fails, with its name and no value", () => {
  const { agent, ...without } = listed(terminal);
  const { status, stdout } = checkAgainst(without, { ...shown(terminal), created_ms: "secret-text" });
  assert.equal(status, 1);
  assert.match(stdout, /FAIL hc ls: the fake has "agent"/);
  assert.match(stdout, /FAIL hc get: "created_ms" is number in the fake and string in the real one/);
  assert.doesNotMatch(stdout, /secret/);
});

test("a list without terminals is a failure, not a skip", () => {
  const { status, stdout } = checkAgainst(listed(terminal), shown(terminal), { sessions: [] });
  assert.equal(status, 1);
  assert.match(stdout, /FAIL hc ls: the fake has "terminals"/);
});

test("without the real hc the check says that it was skipped", () => {
  const { status, stdout } = spawnSync(process.execPath, [script], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.equal(status, 0);
  assert.match(stdout, /Skipped/);
});
