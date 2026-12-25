import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { find, press, texts } = await import("gpui-kit");
const { splitBlocks } = await import("../mods/bots/code-blocks.js");
const { markdown } = await import("../mods/bots/pieces.js");

const prompt = "Use the skill:\n\n- One\n  ```\n\tTab  ";
const answer = `Here it is.\n\n~~~text\n${prompt}\n~~~\n\nRun it later:\n\`\`\`sh\nls\n\`\`\``;

test("each block has a button that copies only its text, exactly", () => {
  const copied = [];
  const later = [];
  const cx = { notify() {}, timer: { after: (_time, work) => later.push(work) }, write_to_clipboard: (text) => copied.push(text) };
  const draw = () => markdown("m1", answer);
  assert.deepEqual(texts(draw()).filter((text) => /^Cop/.test(text)), ["Copy", "Copy"]);
  press(draw(), "copy-block-m1-1", cx);
  press(draw(), "copy-block-m1-3", cx);
  assert.deepEqual(copied, [prompt, "ls"]);
  assert.deepEqual(texts(draw()).filter((text) => /^Cop/.test(text)), ["Copy", "Copied"]);
  later.forEach((work) => work(cx));
  assert.deepEqual(texts(draw()).filter((text) => /^Cop/.test(text)), ["Copy", "Copy"]);
});

test("the answer keeps all its text, in order", () => {
  assert.equal(splitBlocks(answer).map(({ text }) => text).join("\n"), answer);
});

test("a block that is still being written already has the button", () => {
  assert.deepEqual(splitBlocks("Wait\n```\nhalf").map(({ code }) => code), [null, "half"]);
});

test("without a block at the start of a line, the answer is drawn whole and has no button", () => {
  for (const text of ["Plain `code`", "- One\n  ```\n  ls\n  ```\n- Two", "> ```\n> ls\n> ```", "[site][1]\n```\nls\n```\n[1]: https://example.com"]) {
    assert.deepEqual(splitBlocks(text), [{ text, code: null }]);
    assert.equal(find(markdown("m2", text), "copy-block-m2-1"), null);
  }
});

test("an empty block has no button", () => {
  assert.equal(texts(markdown("m3", "One\n```\n```\nTwo")).includes("Copy"), false);
});
