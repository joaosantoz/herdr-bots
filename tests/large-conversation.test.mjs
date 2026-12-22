import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { projectFolder, readAgent } = await import("../mods/bots/transcript.js");
const megabyte = 1024 * 1024;
let bot, count;
beforeEach(() => {
  count = 0;
  bot = { name: "writer", folder: `${world.home}/botz/writer`, address: null };
  rmSync(projectFolder(bot.folder), { recursive: true, force: true });
  mkdirSync(projectFolder(bot.folder), { recursive: true });
  Object.assign(world, { shared: {}, bots: {}, outputs: [] });
});
const line = (type, content, more = {}) => {
  count += 1;
  return JSON.stringify({ type, uuid: `entry-${count}`, timestamp: new Date(Date.UTC(2026, 11, 22, 10) + count * 1000).toISOString(), message: { role: type, content }, ...more });
};
const mine = (text) => line("user", text);
const reply = (text) => line("assistant", [{ type: "text", text }]);
const call = (id, input = { command: "ls", description: `Step ${id}` }, name = "Bash") => line("assistant", [{ type: "tool_use", id, name, input }]);
const answer = (id, content, more = {}) => line("user", [{ type: "tool_result", tool_use_id: id, content }], more);
const image = (size) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo+/".repeat(Math.ceil(size / 13)) } });
const save = (lines) => writeFileSync(`${projectFolder(bot.folder)}/one.jsonl`, `${lines.join("\n")}\n`);
const read = (limit = 400) => readAgent("claude", bot, limit);
const words = (items) => items.map((item) => item.title ?? item.text);
const printed = () => Math.max(...world.outputs.map((output) => Buffer.byteLength(output)));

test("the newest messages are shown when tool results have large images", async () => {
  const steps = Array.from({ length: 12 }, (_, index) => [call(`shot-${index}`), answer(`shot-${index}`, [{ type: "text", text: "Saved" }, image(megabyte)], { toolUseResult: { file: { base64: "A".repeat(megabyte) } } })]);
  save([mine("Look at the screens"), ...steps.flat(), reply("All screens are fine")]);
  const items = await read();
  assert.deepEqual([words(items)[0], words(items).at(-1), items.length], ["Look at the screens", "All screens are fine", 14]);
  assert.equal(items[1].detail, "ls\n\nSaved");
  assert.ok(printed() < megabyte, `${printed()} bytes`);
});
test("an image sent by the user keeps its words", async () => {
  save([line("user", [{ type: "text", text: "What is this?" }, image(9 * megabyte)]), reply("A cat")]);
  assert.deepEqual(words(await read()), ["What is this?", "A cat"]);
  assert.ok(printed() < megabyte);
});
test("a long result is shortened without changing what the step shows", async () => {
  const text = `${'é"\\\n\u0001😀 '.repeat(200000)}end`;
  const patch = [{ lines: [`+${"x".repeat(9000)}`, "-old", " same", "+new"] }];
  save([call("edit", { file_path: "/a/b.js", new_string: text }, "Edit"), answer("edit", text, { toolUseResult: { originalFile: text, structuredPatch: patch } }), call("list"), answer("list", text)]);
  const [edited, listed] = await read();
  assert.deepEqual([edited.title, edited.changes, edited.detail], ["Edited b.js", { added: 2, removed: 1 }, JSON.stringify({ file_path: "/a/b.js", new_string: text }, null, 2).slice(0, 3000)]);
  assert.equal(listed.detail, `ls\n\n${text}`.slice(0, 3000));
  assert.ok(printed() < megabyte);
});
test("long messages are never shortened", async () => {
  const text = `Start ${"word ".repeat(100000)}end`;
  save([mine(text), reply(text)]);
  assert.deepEqual(words(await read()), [text, text]);
});
test("too many steps leave out old steps, not messages", async () => {
  const lines = Array.from({ length: 200 }, () => " kept line").concat("+one");
  const steps = Array.from({ length: 150 }, (_, index) => [call(`step-${index}`), answer(`step-${index}`, "ok", { toolUseResult: { structuredPatch: Array(60).fill({ lines }) } })]);
  save([mine("Start"), ...steps.flat(), reply("End")]);
  const items = await read();
  assert.deepEqual([words(items)[0], words(items).at(-2), words(items).at(-1)], ["Start", "Step step-149", "End"]);
  assert.ok(printed() < 7 * megabyte);
});
test("too many long messages keep the newest", async () => {
  save(Array.from({ length: 12 }, (_, index) => reply(`${index} ${"x".repeat(megabyte)}`)));
  const items = await read();
  assert.ok(items.length >= 3 && items.length < 12);
  assert.ok(items.at(-1).text.startsWith("11 "));
  assert.ok(printed() < 7 * megabyte);
});
test("only the asked number of lines is read, in order, and other lines don't count", async () => {
  save([...Array.from({ length: 9 }, (_, index) => [reply(`Reply ${index}`), JSON.stringify({ type: "progress", note: "x" })]).flat(), '{"type":"user","message":']);
  assert.deepEqual(words(await read(4)), ["Reply 6", "Reply 7", "Reply 8"]);
});
test("a queued message and an empty file", async () => {
  save([JSON.stringify({ type: "attachment", uuid: "q", timestamp: "2026-12-22T10:00:00.000Z", attachment: { type: "queued_command", prompt: "Also this" } })]);
  assert.deepEqual(words(await read()), ["Also this"]);
  writeFileSync(`${projectFolder(bot.folder)}/one.jsonl`, "");
  assert.deepEqual(await read(), []);
});
