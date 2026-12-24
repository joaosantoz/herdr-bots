import "./support/register.mjs";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { parseEntries } = await import("../mods/bots/transcript.js");
const { findSaved } = await import("../mods/bots/saved.js");

const typed = ["<div> is broken, fix it", "<b>", "<my-tag> x", "<command-name>", "<system-reminder> is what I see"];
const marks = ["task-notification", "system-reminder", "local-command-caveat", "local-command-stdout", "local-command-stderr", "command-name", "command-message", "command-args", "bash-input", "bash-stdout", "bash-stderr"];
const folder = () => `${world.home}/botz/eva`;

const line = (text, index, extra) => ({ type: "user", uuid: `u${index}`, sessionId: "s", cwd: folder(), timestamp: `2026-01-02T01:00:${String(index).padStart(2, "0")}.000Z`, message: { role: "user", content: text }, ...extra });
const lines = () => [
  ...typed.map((text, index) => line(`${text} word`, index, { origin: { kind: "human" } })),
  ...marks.map((mark, index) => line(`<${mark}>word</${mark}>`, 20 + index)),
  line("<div> of an old line word", 50),
];

beforeEach(() => {
  Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } });
  rmSync(world.home, { recursive: true, force: true });
  const project = `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
  mkdirSync(project, { recursive: true });
  mkdirSync(folder(), { recursive: true });
  appendFileSync(`${project}/s.jsonl`, lines().map((entry) => `${JSON.stringify(entry)}\n`).join(""));
});

const shown = [...typed.map((text) => `${text} word`), "<div> of an old line word"];

test("a message that starts with a tag is in the conversation, and the marks of the agents aren't", () => {
  assert.deepEqual(parseEntries(lines()).map((item) => [item.kind, item.text]), shown.map((text) => ["mine", text]));
});

test("the search finds the same messages that the conversation shows", async () => {
  assert.deepEqual((await findSaved(folder(), ["word"])).map((item) => item.text).sort(), [...shown].sort());
});

test("what the agent adds beside a typed line doesn't take the place of an older message", async () => {
  const project = `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
  const queued = (index) => ({ type: "attachment", uuid: `q${index}`, cwd: folder(), timestamp: "2026-01-02T02:00:00.000Z", attachment: { type: "queued_command", prompt: "nothing here", origin: { kind: "human" }, rendered: [{ content: "<system-reminder>zebra</system-reminder>" }] } });
  appendFileSync(`${project}/s.jsonl`, [line("the zebra is here", 51), ...Array.from({ length: 45 }, (_, index) => queued(index))].map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  assert.deepEqual((await findSaved(folder(), ["zebra"])).map((item) => item.text), ["the zebra is here"]);
});
