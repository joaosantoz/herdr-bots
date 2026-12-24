import "./support/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { TaskDialog } = await import("../mods/bots/task-dialog.js");

const problem = "Claude Code can't find the skill gone";
const hint = (reason) => TaskDialog.prototype.hint.call({ names: ["writer"], bot: "writer", task: null, reason: () => reason, skillProblem: () => problem });

test("the foot of a card doesn't repeat the skill problem that the top shows", () => {
  assert.equal(hint(problem), "Choose another or None.");
  assert.equal(hint(""), `${problem}. Choose another or None.`);
});
