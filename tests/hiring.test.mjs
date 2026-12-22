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

test("the recruiter hires by job, confirms before writing and gives no personality", () => {
  const { instructions } = recruiter("claude");
  for (const item of ["Job", "Input and output", "First move", "Limits", "Where it works", "Done when", "How to answer"]) assert.ok(instructions.includes(`\n- ${item}: `), item);
  assert.match(instructions, /wait for the user to confirm before you write/);
  assert.match(instructions, /Do not write a personality/);
  assert.match(instructions, /## Reviewing[\s\S]*Change nothing until the user approves it/);
  assert.doesNotMatch(instructions, /voice|playful/i);
});

test("the recruiter writes how other bots see the new bot instead of handing the text to the user", () => {
  const { instructions } = recruiter("claude");
  assert.match(instructions, /\n- AGENTS\.md: .*"## How other bots see it"/);
  assert.doesNotMatch(instructions, /Give the user a text/);
});
