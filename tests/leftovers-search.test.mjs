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

test("a word far inside a block of code keeps the characters of the code", () => {
  const code = "```py\n" + "x = 1\n".repeat(150) + "def __init__(self): zebra\n```";
  assert.match(excerptOf("zebra", code), /def __init__\(self\): zebra/);
});

test("a result that starts inside a long word starts at the match, not inside an emoji", () => {
  assert.equal(excerptOf("zebra", `${"👨‍👩‍👧‍👦".repeat(4)}xxxxxzebra`), "…zebra");
});

test("many empty lines before the word don't make the search slow", () => {
  const start = Date.now();
  excerptOf("zebra", `${"\n".repeat(20000)}${"x ".repeat(400)}zebra`);
  assert.ok(Date.now() - start < 100);
});

test("the part that is read around the word doesn't cut a pair in half", () => {
  const found = excerptOf("zebra", `a 🎉${" ".repeat(599)}zebra${" ".repeat(594)}🎉 b`);
  assert.equal(found.isWellFormed(), true);
});
