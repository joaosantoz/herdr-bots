import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { matcher } = await import("../mods/bots/matching.js");

const excerptOf = (word, text) => matcher([word]).excerpt(text).text;

test("the result of a search doesn't cut a joined emoji in the middle", () => {
  const before = `zebra ${"x".repeat(80)}`;
  assert.equal(excerptOf("zebra", `${before} 👨‍👩‍👧‍👦 end`), `${before}…`);
});
