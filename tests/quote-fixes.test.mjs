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
  const shown = texts(quoteInField({ author: "writer", text: "**Plan**:\n\n- build\n2. run `checks`" }, () => {}));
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
