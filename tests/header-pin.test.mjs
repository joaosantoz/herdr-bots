import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press } = await import("gpui-kit");
const base = "../mods/bots/";
const { BotsChat } = await import(base + "chat.js");
const { BotsList } = await import(base + "list.js");
const { RoomChat } = await import(base + "room.js");
const { createRoom, roomsVersion } = await import(base + "rooms.js");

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
    waiting: quiet,
    changes: quiet,
    results: { isActive: () => false, render: () => [] },
    hovered: null,
    search: { value: () => "" },
  });
  const drawn = () => find(list.render(cx), "bots");
  const idOf = (element) => element.node.calls.find(([key]) => key === "id")?.[1][0];
  return { drawn, first: () => drawn().node.kids.map(idOf).find((id) => /^(bot|room)-/.test(id)) };
}

async function openRoom() {
  await createRoom("team", ["writer", "planner"]);
  world.shared["bots.selected"] = "#team";
  const room = new RoomChat();
  room.init(cx);
  room.render(cx);
  await settle();
  return () => room.render(cx);
}

function openChat() {
  const chat = new BotsChat();
  chat.init(cx, { follow: () => null, freeOption: () => -1 });
  return () => chat.header({ name: "writer", agent: "claude", status: "idle", address: "t-writer" });
}

const labelIn = (drawn, id) => find(drawn, id)?.node.calls.find(([key]) => key === "accessibility_label")[1][0] ?? null;

for (const [kind, key, name, row, open] of [["bot", "writer", "writer", "bot-writer", openChat], ["room", "#team", "team", "room-team", openRoom]]) {
  test(`the header of a ${kind} pins it to the top of the list, and both show it`, async () => {
    const header = await open();
    const list = openList();
    assert.notEqual(list.first(), row);
    assert.deepEqual([labelIn(header(), "toggle-pin"), labelIn(list.drawn(), `pin-${key}`)], [`Pin ${name}`, null]);
    press(header(), "toggle-pin", cx);
    assert.deepEqual(world.shared["bots.pinned"], [key]);
    assert.equal(list.first(), row);
    assert.deepEqual([labelIn(header(), "toggle-pin"), labelIn(list.drawn(), `pin-${key}`)], [`Unpin ${name}`, `Unpin ${name}`]);
    press(list.drawn(), `pin-${key}`, cx);
    assert.deepEqual(world.shared["bots.pinned"], []);
    assert.equal(labelIn(header(), "toggle-pin"), `Pin ${name}`);
  });
}
