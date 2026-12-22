import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const { world } = await import("herdr");
const { foldedItems, parsers } = await import("../mods/bots/transcript.js");
let count = 0;
beforeEach(() => {
  count = 0;
  Object.assign(world, { shared: {}, bots: {} });
  mkdirSync(`${world.home}/botz`, { recursive: true });
});
const line = (type, content, more = {}) => {
  count += 1;
  return JSON.stringify({ type, uuid: `entry-${count}`, timestamp: `2026-12-22T10:00:${String(count).padStart(2, "0")}.000Z`, message: { role: type, content }, ...more });
};
const prompt = (text) => line("user", `\n\n<pasted_content id="1">\n${text}\n</pasted_content>`);
const reply = (text) => line("assistant", [{ type: "text", text }]);
const command = (id) => line("assistant", [{ type: "tool_use", id, name: "Bash", input: { command: "ls", description: "List files" } }]);
const received = (text) => prompt(`<hc from="t1 planner">${text}</hc>`);
const shown = async (...lines) => (await foldedItems("writer", parsers.claude(lines))).map((item) => item.title ?? item.text);
const room = prompt("[room team #1]\n\nUser: hi");
const task = prompt("[task #1] Count\n\nCount the files");

test("the work that another bot asks for after a room or a task is shown, with its answer", async () => {
  for (const [first, title] of [[room, "Answered in the room team"], [task, "Worked on the task Count"]])
    assert.deepEqual(await shown(first, reply("Hello"), received("Plan it"), reply("I will read"), command("one"), reply("Can I go on?")), [
      title,
      "Message from t1 planner",
      "I will read",
      "List files",
      "Can I go on?",
    ]);
});
test("a message that arrives in the middle of a room answer or a task stays inside it", async () => {
  assert.deepEqual(await shown(room, command("one"), received("By the way"), reply("Hello")), ["Answered in the room team"]);
  assert.deepEqual(await shown(task, command("one"), received("By the way"), reply("Three\nRESULT: done")), ["Worked on the task Count"]);
});
test("a room message after the work of another bot is folded again", async () => {
  assert.deepEqual(await shown(received("Plan it"), reply("Done"), room, reply("Hello")), ["Message from t1 planner", "Done", "Answered in the room team"]);
});
