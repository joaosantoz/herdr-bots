import "./support/register.mjs";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { rest } from "./support/rest.mjs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const { RoomChat } = await import("../mods/bots/room.js");
const { writeDrafts } = await import("../mods/bots/drafts.js");
const { selectRoom } = await import("../mods/bots/team.js");
const { query } = await import("../mods/bots/database.js");
const rooms = await import("../mods/bots/rooms.js");

const cx = { notify() {}, spawn: (work) => work(cx), bind_keys() {}, timer: { every() {}, after() {} } };
const members = ["dante", "nilo", "iris"];

beforeEach(async () => {
  writeDrafts();
  await rest();
  rmSync(world.home, { recursive: true, force: true });
  members.forEach((bot) => mkdirSync(`${world.home}/botz/${bot}`, { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": Object.fromEntries(members.map((bot) => [bot, "claude"])) }, bots: {}, hc: [], onHc: null, notified: [], props: { botsRoot: "~/botz", overlay: "o" } });
  await rooms.createRoom("crew", members);
  await rooms.readRooms();
  selectRoom("crew");
});

async function openRoom() {
  const room = new RoomChat();
  room.init(cx);
  room.render(cx);
  await rest();
  return room;
}

function shownAfter(room, text) {
  room.message.set_value("");
  room.message.type(text, cx);
  return texts(find(room.render(cx), "recipients"));
}

test("before sending, the field names who will receive the message", async () => {
  const room = await openRoom();
  assert.equal(find(room.render(cx), "recipients"), null);
  assert.deepEqual(shownAfter(room, "ship it"), ["To dante"]);
  assert.deepEqual(shownAfter(room, "@nilo and @iris, ship it"), ["To iris, nilo"]);
  assert.deepEqual(shownAfter(room, "@all ship it"), ["To dante, iris, nilo"]);
  await rooms.postMessage("crew", "iris", "done", 0, []);
  await room.load("crew", cx);
  assert.deepEqual(shownAfter(room, "ship it"), ["To iris"]);
});

test("a member named without @ is offered, and one click mentions it", async () => {
  const room = await openRoom();
  assert.deepEqual(shownAfter(room, "tell Nilo and iris. See nilo.md, dante@iris and dante's"), ["To dante", "Mention iris", "Mention nilo"]);
  assert.deepEqual(shownAfter(room, "ask nilo, then iris"), ["To dante", "Mention iris", "Mention nilo"]);
  press(room.render(cx), "mention-nilo", cx);
  assert.equal(room.message.value(), "ask @nilo, then iris");
  assert.deepEqual(texts(find(room.render(cx), "recipients")), ["To nilo", "Mention iris"]);
  room.send(room.message.value(), cx);
  await rest();
  assert.deepEqual(await query`select bot from room_deliveries`, [{ bot: "nilo" }]);
});
