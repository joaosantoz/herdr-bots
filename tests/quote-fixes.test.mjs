import "./support/register.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const { quoteInField } = await import("../mods/bots/quote-view.js");
const { giveMessageBack, readQuote, saveQuote } = await import("../mods/bots/quotes.js");
const { readDraft, saveDraft } = await import("../mods/bots/drafts.js");
const { FoundMessage } = await import("../mods/bots/found.js");
const { div } = await import("gpui-kit");

const first = { id: "1", author: "writer", text: "the plan" };
const second = { id: "2", author: "scout", text: "other" };

beforeEach(() => Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } }));

test("a quote shows plain text, without the marks of bold and lists", () => {
  const shown = texts(quoteInField({ author: "writer", text: "**Plan**:\n\n- build\n- run `checks`" }, () => {}));
  assert.ok(shown.includes("Plan: build run checks"), shown.join("|"));
});

test("a message that fails comes back with its quote when the field is empty", () => {
  giveMessageBack("room crew", "old", first);
  assert.deepEqual([readDraft("room crew"), readQuote("room crew")], ["old", first]);
});

test("a message that fails keeps its quote beside a newer one, which stays", () => {
  saveDraft("room crew", "new");
  saveQuote("room crew", second);
  giveMessageBack("room crew", "old", first);
  assert.deepEqual([readDraft("room crew"), readQuote("room crew")], ["> writer: the plan\n\nold\nnew", second]);
});

test("a newer text without a quote doesn't take the quote of the failed one", () => {
  saveDraft("room crew", "new");
  giveMessageBack("room crew", "old", first);
  assert.deepEqual([readDraft("room crew"), readQuote("room crew")], ["> writer: the plan\n\nold\nnew", null]);
});

test("a name in the quote that joins the text calls nobody", () => {
  saveDraft("room crew", "new");
  giveMessageBack("room crew", "old", { ...first, text: "@scout check, mail a@b.com" });
  assert.equal(readDraft("room crew"), "> writer: scout check, mail a@b.com\n\nold\nnew");
});

const { plainPreview } = await import("../mods/bots/plain-text.js");

const kept = ["my_file and __init__.py", "see #42", "a -> b", "2026. It was the year", "- 5 degrees", "2 * 3 * 4", "*.js and *.ts", "x > y"];
kept.forEach((text) => test(`plain text keeps ${text}`, () => assert.equal(plainPreview(text), text === "my_file and __init__.py" ? "my_file and __init__.py" : text)));

test("marks of Markdown leave: pairs, headings, quotes and real lists", () => {
  assert.equal(plainPreview("## Title\n> said\n**bold** and *thin* and _soft_ and `my_file`"), "Title said bold and thin and soft and my_file");
  assert.equal(plainPreview("- one\n- two\n1. three\n2. four"), "one two three four");
  assert.equal(plainPreview("```js\nconst a_b = 1;\n```"), "const a_b = 1;");
});

test("a preview left empty shows the text, and no emoji is cut", () => {
  assert.equal(plainPreview(">"), ">");
  assert.equal(plainPreview("ab👩‍💻", 4), "ab");
});

test("a cut quote that joins the text ends with an ellipsis", () => {
  saveDraft("room crew", "new");
  giveMessageBack("room crew", "old", { ...first, isCut: true });
  assert.equal(readDraft("room crew"), "> writer: the plan…\n\nold\nnew");
});

const untouched = ["rm *.log and tmp.*", "src/*.c and include/*.h", "copy **/*.ts and lib/**", "x**2 + y**2"];
untouched.forEach((text) => test(`plain text keeps ${text}`, () => assert.equal(plainPreview(text), text)));

test("code keeps its characters, fenced or in one line", () => {
  assert.equal(plainPreview('```py\n# install\n- a\n- b\nif __name__ == "__main__":\n```'), '# install - a - b if __name__ == "__main__":');
  assert.equal(plainPreview("Run:\n```make``` first"), "Run: make first");
});

test("a preview cut in the middle of an emoji leaves no half of it", () => {
  assert.equal(plainPreview(`x${" ".repeat(478)}😀`), "x");
});
