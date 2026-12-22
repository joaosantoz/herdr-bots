import "./support/register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { folderName } = await import("../mods/bots/create.js");
const { recruiter, recruiterName } = await import("../mods/bots/hiring.js");
const { readSettings } = await import("../mods/bots/templates.js");
test("the recruiter is a valid bot", () => {
  const { instructions, agent, choice, profile } = recruiter("droid");
  assert.equal(folderName(recruiterName), recruiterName);
  assert.match(instructions, /^# bot-resources\n\nYou are bot-resources,/);
  assert.deepEqual(readSettings(JSON.stringify({ ...profile, agent, ...choice })), { agent, choice, profile });
  assert.doesNotMatch(instructions, /undefined/);
});
