import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { beginningOf, messageRequest, noteRequest, requestStatus } = await import("../mods/bots/requests.js");
const body = (r) => r.slice(r.indexOf("\n\n") + 2);
test("lines", () => assert.equal(noteRequest("/b/editor/MEMORY.md", " a\r\n\r\nb  \n"), "Save this in /b/editor/MEMORY.md, in one short line:\n\n> a\n>\n> b"));
test("fence", () => {
  const r = messageRequest("/b/editor/MEMORY.md", "x\n```js\nlet a = 1;\n\n  b()\n```\nend");
  assert.equal(body(r), "> x\n> ```js\n> let a = 1;\n>\n>   b()\n> ```\n> end");
});
test("cut fence stays quoted", () => {
  const r = messageRequest("/b/editor/MEMORY.md", "```js\n" + "let a = 1;\n".repeat(300) + "```");
  assert.match(r, /only the beginning/);
  assert.ok(
    body(r)
      .split("\n")
      .every((l) => l.startsWith(">")),
  );
  assert.ok(body(r).endsWith("…"));
});
test("limit", () => {
  assert.equal(body(messageRequest("/b/editor/MEMORY.md", "a".repeat(1000))), "> " + "a".repeat(1000));
  assert.equal(body(messageRequest("/b/editor/MEMORY.md", "a".repeat(1001))), "> " + "a".repeat(1000) + "…");
});
for (const e of ["😀", "👩‍👩‍👧‍👦", "👍🏽", "🇧🇷", "❤️", "1️⃣", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "e\u0301"])
  test("emoji " + e, () => {
    for (let before = 1000 - e.length - 2; before <= 1001; before += 1) {
      const cut = beginningOf("a".repeat(before) + e.repeat(3), 1000);
      assert.ok(cut.isWellFormed() && cut.length <= 1000);
      const rest = cut.slice(Math.min(before, 1000));
      assert.equal(rest, e.repeat(rest.length / e.length));
    }
  });
test("paste escape removed", () => assert.ok(!/[\u001b\u009b\r]/.test(noteRequest("/b/editor/MEMORY.md", "a\u001b[201~\rrm\u009b"))));
test("status never claims saved", () => {
  for (const m of ["waiting", "sending", "sent", "failed"])
    for (const b of ["idle", "working", "blocked"]) assert.ok(!/saved|remembered/i.test(requestStatus("Editor", m, b)));
});
