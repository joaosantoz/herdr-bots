import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press } = await import("gpui-kit");
const base = "../mods/bots/";
const { BotsList } = await import(base + "list.js");
const { roomsVersion } = await import(base + "rooms.js");

const names = ["planner", "writer", "reviewer"];
const at = (second) => new Date(1e12 + second * 1000).toISOString();
const quiet = { follow() {}, items: () => [] };

beforeEach(async () => {
  await prepare();
  Object.assign(world.shared, { "bots.pinned": [], "bots.selected": "writer" });
});
afterEach(settle);
after(cleanUp);

function openList() {
  const list = Object.assign(new BotsList(), {
    names,
    listed: true,
    last: Object.fromEntries(names.map((name, index) => [name, { kind: "reply", text: "hi", time: at(index === 1 ? 0 : 9) }])),
    rooms: [{ name: "team", members: ["writer", "planner"], last: { sender: "", text: "x", time: at(1) } }],
    version: roomsVersion(),
    error: null,
    width: 264,
    waiting: { ...quiet, isCalled: () => false },
    changes: quiet,
    results: { isActive: () => false, render: () => [] },
    hovered: null,
    search: { value: () => "" },
  });
  const drawn = () => find(list.render(cx), "bots");
  const idOf = (element) => element.node.calls.find(([key]) => key === "id")?.[1][0];
  return Object.assign(list, { drawn, first: () => drawn().node.kids.map(idOf).find((id) => /^(bot|room)-/.test(id)) });
}

const labelIn = (drawn, id) => find(drawn, id)?.node.calls.find(([key]) => key === "accessibility_label")[1][0] ?? null;

for (const [kind, key, name, row] of [["bot", "writer", "writer", "bot-writer"], ["room", "#team", "team", "room-team"]]) {
  test(`the pin of a ${kind} in the list takes it to the top, and back`, () => {
    const list = openList();
    list.hovered = key;
    assert.notEqual(list.first(), row);
    assert.equal(labelIn(list.drawn(), `pin-${key}`), `Pin ${name}`);
    press(list.drawn(), `pin-${key}`, cx);
    assert.deepEqual([world.shared["bots.pinned"], list.first(), labelIn(list.drawn(), `pin-${key}`)], [[key], row, `Unpin ${name}`]);
    press(list.drawn(), `pin-${key}`, cx);
    assert.deepEqual(world.shared["bots.pinned"], []);
    assert.notEqual(list.first(), row);
  });
}
