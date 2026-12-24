import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { compareConversations, conversationKey, isUnread, updatedRead, togglePinned } = await import("../mods/bots/conversations.js");
const at = (s) => new Date(1e12 + s * 1000).toISOString(),
  ms = (s) => 1e12 + s * 1000;
const bot = (name, s, extra = {}) => ({ name, status: "idle", last: s === null ? undefined : { time: at(s), received: true }, ...extra });
const room = (name, s, extra) => ({ ...bot(name, s, extra), room: true });
test("no record yet: not unread, then baseline makes the next one unread", () => {
  assert.equal(isUnread(bot("a", 5), {}), false);
  const read = updatedRead({}, [bot("a", 5), bot("n", null)], null);
  assert.deepEqual(read, { a: ms(5), n: 0 });
  assert.equal(isUnread(bot("a", 5), read), false);
  assert.equal(isUnread(bot("a", 6), read), true);
  assert.equal(isUnread(bot("n", 1), read), true);
});
test("own last", () => assert.equal(isUnread({ name: "a", last: { time: at(9), received: false } }, { a: ms(1) }), false));
test("equal and missing and invalid times", () => {
  assert.equal(isUnread(bot("a", 5), { a: ms(5) }), false);
  for (const last of [undefined, { received: true }, { received: true, time: "x" }]) assert.equal(isUnread({ name: "a", last }, { a: ms(1) }), false);
  const read = { a: ms(1) };
  assert.equal(updatedRead(read, [bot("a", null)], "a"), read);
});
test("open marks only itself; unchanged returns same object; stale kept harmlessly", () => {
  const read = { a: ms(1), "#a": ms(1), gone: ms(3) };
  const next = updatedRead(read, [bot("a", 5), room("a", 5)], "#a");
  assert.deepEqual(next, { a: ms(1), "#a": ms(5), gone: ms(3) });
  assert.equal(isUnread(bot("a", 5), next), true);
  assert.equal(isUnread(room("a", 5), next), false);
  assert.equal(updatedRead(next, [bot("a", 5), room("a", 5)], "#a"), next);
  assert.equal(updatedRead(next, [bot("a", 5), room("a", 5)], null), next);
  assert.equal(updatedRead(next, [bot("a", 5)], "gone"), next);
});
test("order", () => {
  const list = [
    bot("old", 1),
    bot("new", 9),
    bot("pin", 2, { pinned: true }),
    bot("blocked", 0, { status: "blocked" }),
    bot("both", null, { status: "blocked", pinned: true }),
    room("pin2", 3, { pinned: true }),
    bot("none", null),
    bot("also", null),
  ];
  assert.deepEqual(
    list.sort(compareConversations).map((c) => c.name),
    ["both", "blocked", "pin2", "pin", "new", "old", "also", "none"],
  );
});
test("pins", () => {
  assert.deepEqual(togglePinned(["a"], "#a"), ["a", "#a"]);
  assert.deepEqual(togglePinned(["a", "#a"], "a"), ["#a"]);
  assert.equal(conversationKey({ name: "a", room: true }), "#a");
});
