import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const { RoomChat } = await import("../mods/bots/room.js");

function roomWith(value) {
  Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } });
  let typed = value;
  const room = Object.assign(Object.create(RoomChat.prototype), { loaded: true, messages: [], name: "crew", mentions: { restored() {} } });
  room.message = { value: () => typed, set_value: (next) => (typed = next), set_selected_range() {}, focus() {} };
  return room;
}

test("Mention offers only names that are outside the quoted lines", () => {
  const quoted = roomWith("> writer: scout knows\n\nask writer");
  assert.ok(!texts(quoted.recipients(["writer", "scout"])[0]).includes("Mention scout"));
  const written = roomWith("> scout: hi\n\nask scout");
  written.mention("scout", { notify() {} });
  assert.equal(written.message.value(), "> scout: hi\n\nask @scout");
});

test("Mention skips a name inside code", () => {
  const room = roomWith("run `scout --all`\n```\nscout\n```\nthen ask scout");
  room.mention("scout", { notify() {} });
  assert.equal(room.message.value(), "run `scout --all`\n```\nscout\n```\nthen ask @scout");
});
