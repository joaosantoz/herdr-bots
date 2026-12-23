import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
const { world } = await import("herdr");
const { avatar } = await import("../mods/bots/avatar.js");

beforeEach(() => Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } }));

const movesWhen = (status) => avatar({ name: "editor", status }, 100).node.kids[0].node.calls.filter(([name]) => name === "loop").map(([, given]) => given);

test("a bot moves only while it starts, works or needs you", () => {
  assert.deepEqual(movesWhen("starting"), [["top", { from: 0, to: 3, period: 1800 }]]);
  assert.deepEqual(movesWhen("working"), [["top", { from: 2, to: -6, period: 620 }]]);
  assert.deepEqual(movesWhen("blocked"), [["top", { from: 3, to: -9, period: 380 }]]);
  ["idle", "done", "offline", "unknown"].forEach((status) => assert.deepEqual(movesWhen(status), [], status));
});
