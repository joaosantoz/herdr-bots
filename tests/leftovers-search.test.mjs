import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { matcher } = await import("../mods/bots/matching.js");

const excerptOf = (word, text) => matcher([word]).excerpt(text).text;

test("the result of a search doesn't cut a joined emoji in the middle", () => {
  const before = `zebra ${"x".repeat(80)}`;
  assert.equal(excerptOf("zebra", `${before} 👨‍👩‍👧‍👦 end`), `${before}…`);
});

test("the result of a search keeps the > of a tag and takes the marks of Markdown", () => {
  assert.equal(excerptOf("broken", "<div> is broken, fix it"), "<div> is broken, fix it");
  assert.equal(excerptOf("plan", "## **The plan** for `my_file`"), "The plan for my_file");
  assert.equal(excerptOf("**", "say **bold**"), "say **bold**");
});
