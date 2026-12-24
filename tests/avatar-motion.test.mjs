import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
const { world } = await import("herdr");
const { avatar } = await import("../mods/bots/avatar.js");
const { lightened } = await import("../mods/bots/pieces.js");

beforeEach(() => Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" }, window: undefined }));

const nodesOf = (element) => (element?.node ? [element.node, ...element.node.kids.flatMap(nodesOf)] : []);
const drawn = (status, isWorkingHere = true) => nodesOf(avatar({ name: "editor", status }, 100, undefined, isWorkingHere));
const callsOf = (nodes, wanted) => nodes.flatMap((node) => node.calls).filter(([name]) => name === wanted).map(([, given]) => given);
const periodsWhen = (status, isWorkingHere) => callsOf(drawn(status, isWorkingHere), "spin").flat();

test("an arc turns around a bot only while it starts, works or needs you, each at its own pace", () => {
  assert.deepEqual(["starting", "working", "blocked"].map((status) => periodsWhen(status)), [[1800], [900], [600]]);
  ["idle", "done", "offline", "unknown"].forEach((status) => assert.deepEqual(periodsWhen(status), [], status));
});

test("the arc of each state has its own color", () => {
  const colorOf = (status) => callsOf(drawn(status).filter((node) => node.calls.some(([name]) => name === "spin")), "text_color").flat()[0];
  assert.equal(new Set(["starting", "working", "blocked"].map(colorOf)).size, 3);
});

test("a bot that works somewhere else stays still, and one that needs you moves in every place", () => {
  assert.deepEqual(periodsWhen("working", false), []);
  assert.deepEqual(periodsWhen("blocked", false), [600]);
});

test("nothing turns while the window is hidden", () => {
  world.window = { visible: false };
  assert.deepEqual(periodsWhen("working"), []);
});

const folder = new URL("../mods/bots/", import.meta.url);
const names = (await readdir(folder)).filter((file) => file.endsWith(".js"));
const sources = await Promise.all(names.map(async (file) => [file, await readFile(new URL(file, folder), "utf8")]));
const filesWith = (pattern) => sources.filter(([, source]) => pattern.test(source)).map(([file]) => file);

test("only motions.js moves something forever, and never with a loop, which makes Herdr build the whole view for each step", () => {
  assert.deepEqual([filesWith(/\.loop\(/), filesWith(/\.spin\(/)], [[], ["motions.js"]]);
});

test("only what covers an arc changes its opacity on hover, because then Herdr builds the whole view for each step of the arc", () => {
  assert.deepEqual(filesWith(/\.(hover|active|focus)\(\s*\(\w+\)\s*=>\s*\w+(\s*\.\w+\(([^()]|\([^()]*\))*\))*?\s*\.(opacity|visible|invisible)\(/), ["motions.js"]);
});

test("the menu of mentions and what is dragged cover the arcs", () => {
  assert.deepEqual(filesWith(/coversArcs\([hv]_flex\(\)\)/).toSorted(), ["board-drag.js", "mention-menu.js", "team-view.js"]);
});

test("the arc goes 3 px beyond the bot on each side", () => {
  const nodes = drawn("working");
  const holder = nodes.find((node) => node.kids.some((kid) => kid.node?.calls.some(([name]) => name === "spin")));
  assert.deepEqual([callsOf([holder], "left"), callsOf([holder], "top"), callsOf([holder.kids[0].node], "size")], [[[-3]], [[-3]], [[106]]]);
});

test("the color of a button under the mouse is right with a transparent color of the theme too", () => {
  assert.deepEqual(["#112233", "#11223344"].map(lightened), ["#112233d9", "#112233d9"]);
});
