import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
const { world } = await import("herdr");
const b = "../mods/bots/";
const { BotNotice } = await import(b + "notice.js");
const { BotsList } = await import(b + "list.js");

const behind = {
  "the board": { "bots.view": "board" },
  "the team view": { "bots.view": "team" },
  "the settings": { "bots.view": "settings" },
  "an Inbox that covers the chat": { "bots.inbox": true, "bots.inboxCovers": true },
  "the expanded terminal": { "bots.expanded": true },
};

const back = { "bots.view": "chat", "bots.inbox": false, "bots.inboxCovers": false, "bots.expanded": false };

beforeEach(() => Object.assign(world, { shared: { "bots.selected": "editor" }, bots: { editor: "idle", reviewer: "idle" }, window: { visible: true }, closed: [], props: { botsRoot: "~/botz", overlay: "notice-1", action: { args: { terminal: "t-editor" } } } }));
after(() => rmSync(world.home, { recursive: true, force: true }));

const at = (seconds) => new Date(1e12 + seconds * 1000).toISOString();
const conversation = (key, seconds) => [{ name: key.replace("#", ""), room: key.startsWith("#"), last: { time: at(seconds) } }];

function reading(key) {
  const list = Object.create(BotsList.prototype);
  list.last = { editor: {} };
  list.readTimes(conversation(key, 1));
  return (seconds) => list.readTimes(conversation(key, seconds))[key];
}

const isClosed = () => {
  world.closed = [];
  new BotNotice().init();
  return world.closed.length === 1;
};

for (const [what, state] of Object.entries(behind)) {
  test(`a message behind ${what} stays unread until the chat is back`, () => {
    const read = reading("editor");
    Object.assign(world.shared, state);
    assert.equal(read(2), Date.parse(at(1)));
    Object.assign(world.shared, back);
    assert.equal(read(2), Date.parse(at(2)));
  });
}

test("a message that arrives with the window hidden stays unread until it shows", () => {
  const read = reading("editor");
  world.window = { visible: false };
  assert.equal(read(2), Date.parse(at(1)));
  world.window = { visible: true };
  assert.equal(read(2), Date.parse(at(2)));
});

test("a room behind the board stays unread until the chat is back", () => {
  world.shared["bots.selected"] = "#one";
  const read = reading("#one");
  world.shared["bots.view"] = "board";
  assert.equal(read(2), Date.parse(at(1)));
  world.shared["bots.view"] = "chat";
  assert.equal(read(2), Date.parse(at(2)));
});

test("a notice closes by itself only when its bot is on the screen", () => {
  assert.equal(isClosed(), true);
  for (const [what, state] of Object.entries(behind).filter(([what]) => what !== "the expanded terminal")) {
    Object.assign(world.shared, state);
    assert.equal(isClosed(), false, what);
    Object.assign(world.shared, back);
    assert.equal(isClosed(), true, `back from ${what}`);
  }
  world.window = { visible: false };
  assert.equal(isClosed(), false);
});

test("expanded, a notice about the bot of the shown terminal still closes", () => {
  world.shared["bots.expanded"] = true;
  assert.equal(isClosed(), true);
  world.shared["bots.selected"] = "reviewer";
  assert.equal(isClosed(), false);
});

test("expanded with a room selected, the notice of a member stays", () => {
  Object.assign(world.shared, { "bots.rooms": { one: ["editor", "reviewer"] }, "bots.selected": "#one" });
  assert.equal(isClosed(), true);
  world.shared["bots.expanded"] = true;
  assert.equal(isClosed(), false);
  world.shared["bots.expanded"] = false;
  assert.equal(isClosed(), true);
});
