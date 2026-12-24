import "./support/register.mjs";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { isFromTerminal, parseEntries, projectFolder } = await import("../mods/bots/transcript.js");
const { findSaved } = await import("../mods/bots/saved.js");

const folder = () => `${world.home}/botz/planner`;
const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "" } };
const line = (text, index = 1) => ({ type: "user", uuid: `u${index}`, cwd: folder(), timestamp: `2026-01-02T01:00:0${index}.000Z`, origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text }, image] } });
const shown = (text) => parseEntries([line(text)]).map((item) => (item.received ? [item.message.from, item.message.text] : ["user", item.text]));
const save = (...entries) => writeFileSync(`${projectFolder(folder())}/one.jsonl`, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));

const tagged = '<hc from="t9 writer">/pictures/wide.png\n(The word is ready.)</hc>';
const pasted = `\n\n<pasted_content id="1">\n${tagged}\n</pasted_content id="1">\n`;
const fromBot = {
  "three pictures": `[Image #26] [Image #27] [Image #28] ${tagged}`,
  "one picture": `[Image #1] ${tagged}`,
  "a picture and a pasted text": `[Image #1] ${pasted}`,
  "a picture inside the pasted text": `\n\n<pasted_content id="1">\n[Image #1] ${tagged}\n</pasted_content id="1">\n`,
};
const fromUser = {
  "a picture and words": "[Image #1] What is this word?",
  "a picture alone": "[Image #1] word",
  "a picture, a quote and words after it": `[Image #1] ${tagged} What does it mean?`,
  "a picture, words and a quote": `[Image #1] What is this? ${tagged}`,
  "a picture and two quotes": `[Image #1] ${tagged}\n${tagged}`,
  "a picture and a tag that never closes": '[Image #1] <hc from="t9 writer">word',
};

beforeEach(() => {
  Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } });
  rmSync(`${world.home}/.claude`, { recursive: true, force: true });
  mkdirSync(projectFolder(folder()), { recursive: true });
  mkdirSync(folder(), { recursive: true });
});

for (const [name, text] of Object.entries(fromBot)) {
  test(`a message of a bot with ${name} shows the name of the bot`, async () => {
    assert.deepEqual(shown(text), [["t9 writer", "/pictures/wide.png\n(The word is ready.)"]]);
    assert.equal(isFromTerminal(text), true);
    save(line(text));
    assert.deepEqual(await findSaved(folder(), ["word"]), []);
  });
}

for (const [name, text] of Object.entries(fromUser)) {
  test(`${name} of the user stay with the user`, async () => {
    assert.deepEqual(shown(text), [["user", text]]);
    assert.equal(isFromTerminal(text), false);
    save(line(text));
    assert.deepEqual((await findSaved(folder(), ["word"])).map((item) => item.text), [text]);
  });
}

test("a message of a bot with a picture, in the middle of a task, doesn't bring the task into the search", async () => {
  const reply = (index) => ({ type: "assistant", uuid: `a${index}`, cwd: folder(), timestamp: `2026-01-02T01:00:0${index}.000Z`, message: { role: "assistant", content: [{ type: "text", text: "the word of the task" }] } });
  save(line("[task #1] Count\n\nCount the files", 1), line(fromBot["one picture"], 2), reply(3));
  assert.deepEqual(await findSaved(folder(), ["word"]), []);
});
