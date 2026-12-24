import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { movedKey } = await import("../mods/bots/conversations.js");
test("rename", () => assert.deepEqual(movedKey({ "#a": 5, a: 1 }, ["#a", "a"], "#a", "#b"), { read: { "#b": 5, a: 1 }, pinned: ["#b", "a"] }));
test("delete", () => assert.deepEqual(movedKey({ "#a": 5, a: 1 }, ["#a", "a"], "#a", null), { read: { a: 1 }, pinned: ["a"] }));
test("same name", () => assert.deepEqual(movedKey({ "#a": 5 }, ["#a"], "#a", "#a"), { read: { "#a": 5 }, pinned: ["#a"] }));
test("no record", () => assert.deepEqual(movedKey({}, [], "#a", "#b"), { read: {}, pinned: [] }));
