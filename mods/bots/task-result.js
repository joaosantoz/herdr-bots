import { resemblesNote } from "./team-notes.js";
import { shownName } from "./names.js";

const resultLine = /^RESULT: (done|needs you|not finished)$/;
const folderLine = /^FOLDER: (\/.+)$/;
const resemblesResult = /^\W*RESULT\W*:/;
const onlyResult = "This answer had only its result.";
const problems = {
  "needs you": "needs something from you",
  "not finished": "says it is not finished",
  unreadable: "ended with a result that can't be read",
  missing: "stopped without saying if it is done",
};

export const resultInstruction = `(Your final answer to this message must also have one line in exactly one of these formats, at the end, alone in its line and without formatting:
RESULT: done
RESULT: needs you
RESULT: not finished
Write done only when all that this message asks is finished and what it says under "Done when", if anything, is true. A review or a test that finds problems is done. Write needs you when you can't go on without an answer, a decision or an access from the user, and say what you need. Write not finished in any other case, also when something still runs in the background, and say what is missing. The app reads this line and takes it out. A TEAM NOTE line can come before or after it.)`;

export function splitResult(answer) {
  const lines = answer.split(/\r?\n/);
  const start = lines.findLastIndex((line) => line.trim() && !resemblesNote.test(line) && !resemblesResult.test(line)) + 1;
  const found = lines.flatMap((line, index) => (index >= start && resemblesResult.test(line) ? [index] : []));
  if (!found.length) return { text: answer, result: "missing" };
  const result = found.length === 1 && lines[found[0]].trimEnd().match(resultLine)?.[1];
  if (!result) return { text: answer, result: "unreadable" };
  const folder = lines.slice(0, found[0]).findLast((line) => line.trim())?.trimEnd().match(folderLine)?.[1] ?? null;
  return { text: lines.filter((_line, index) => index !== found[0]).join("\n").trim() || onlyResult, result, folder };
}

export const hasEnding = (answer) => ["done", "needs you"].includes(splitResult(answer).result);

export function withoutResult(answer) {
  const lines = answer.split(/\r?\n/);
  return lines.slice(0, lines.findLastIndex((line) => line.trim() && !resemblesResult.test(line)) + 1).join("\n");
}

export const problemWithResult = (bot, result) => `${shownName(bot)} ${problems[result]}`;
