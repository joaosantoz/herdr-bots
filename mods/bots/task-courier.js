import { hc } from "herdr";
import { instructionsFor, receiveCorrections, receivePlan } from "./delegations.js";
import { neededResults } from "./plan.js";
import { beginningOf, cleaned } from "./requests.js";
import { readSkills, skillProblem, skillRequest } from "./skills.js";
import { hasOpenSubagents, readRunSubagents } from "./subagents.js";
import { problemWithResult, resultInstruction, splitResult } from "./task-result.js";
import { checkInstruction, checkResult, readCheck } from "./task-check.js";
import { claimRun, endStoppedRun, failRun, failUnsentRun, finishRun, leaveUnfinished, markSent, markedRun, returnToBot } from "./tasks.js";
import { acceptNotes, currentNotes, savingInstruction } from "./team-notes.js";
import { agentOf, interruptBot, isBusy, isFree, readBot } from "./team.js";
import { readTone } from "./tone.js";
import { readTurn } from "./turns.js";

const longestReply = 6000;
const longestEnd = 3500;
const longestProblem = 300;
const timeToWake = 20000;

function shortened(reply) {
  if (reply.length <= longestReply) return reply;
  return `${reply.slice(0, longestReply - longestEnd).toWellFormed()}\n[...]\n${reply.slice(-longestEnd).toWellFormed()}`;
}

const ownInstructions = (run, request) => [
  `(You are ${run.bot}. This task comes from the user's board. Your final answer to this message is kept on the card, so end with the result.)`,
  "(Do a small task by yourself. If this one is big, you may split it and use the subagents of your agent, when it has them. End your answer only when all of them have finished.)",
  request.belongs_to_epic && "(If you changed a repository, say in your answer the repository, the branch and the worktree where the work is, and leave that worktree in place.)",
  readTone().instruction,
];

export function promptFor(run, request, instructions = ownInstructions(run, request), notes = null) {
  return [
    `[task #${run.id}] ${request.title}`,
    request.skill && skillRequest(request.skill),
    request.details,
    request.done_when && `Done when:\n${request.done_when}`,
    ...neededResults(request.needed_results ?? []),
    request.previous_reply && `Earlier result, from ${request.previous_bot}:\n${shortened(request.previous_reply)}`,
    request.last_problem && `The last attempt did not end as done. The user's board says: ${request.last_problem}\nLook at what was already done and continue from there instead of starting again.`,
    request.comment && `The user sent this task back with a comment:\n${request.comment}`,
    notes,
    ...instructions,
    run.purpose !== "plan" && request.check && checkInstruction(request.check),
    run.purpose !== "plan" && resultInstruction,
    run.purpose !== "plan" && savingInstruction,
  ].filter(Boolean).join("\n\n");
}

const answerOf = (turn) => {
  const last = turn?.items.at(-1);
  return last?.kind === "reply" ? last.text.trim() : "";
};

async function turnFor(run, bot) {
  const agent = run.switched_from ?? (await agentOf(bot.name));
  const subagents = await readRunSubagents(run, agent, bot);
  return readTurn(agent, bot, run.sent_at, (text) => markedRun(text) === run.id, subagents);
}

async function problemWithSkill(name, skill) {
  if (!skill) return null;
  const bot = { ...readBot(name), agent: await agentOf(name) };
  return skillProblem(bot.agent, skill, await readSkills(bot)) && `Not sent: the skill ${skill} was not found`;
}

async function deliver(run, bot) {
  const instructions = run.purpose ? await instructionsFor(run) : undefined;
  const notes = await currentNotes();
  const claimed = await claimRun(run);
  if (!claimed) return;
  const request = { ...claimed, skill: run.purpose === "plan" ? "" : claimed.skill, check: await readCheck(run.task) };
  const problem = await problemWithSkill(run.bot, request.skill);
  if (problem) {
    await failUnsentRun(run.id, problem);
    return;
  }
  const result = await hc(["send", "--json", "--", bot.address, promptFor(run, request, instructions, notes)]);
  if (result.code === 0) {
    await markSent(run.id);
    return;
  }
  await failRun(run.id, "May not have arrived. Check the conversation");
}

function problemWith(run, turn) {
  if (run.switched_from) return "The agent changed before the end";
  if (turn?.problem) return beginningOf(cleaned(turn.problem), longestProblem);
  if (turn) return "Stopped without a final answer";
  return "No answer was found. Check the conversation";
}

async function keepResult(run, answer) {
  const { text, result, folder } = splitResult(answer);
  const kept = await acceptNotes(run, text);
  if (await receiveCorrections(run, kept)) return;
  const check = result === "done" ? await checkResult(run.task, folder) : null;
  const reply = [kept, check?.report].filter(Boolean).join("\n\n");
  const problem = result === "done" ? check?.problem : problemWithResult(run.bot, result);
  if (check?.failed && (await returnToBot(run.id, reply, problem))) return;
  if (problem) {
    await leaveUnfinished(run.id, reply, problem);
    return;
  }
  await finishRun(run.id, reply);
}

async function keepAnswer(run, answer) {
  if (run.purpose !== "plan") {
    await keepResult(run, answer);
    return;
  }
  if (run.state === "stopping") {
    await endStoppedRun(run.id);
    return;
  }
  await receivePlan(run, splitResult(answer).text);
}

const isComplete = (run, answer) => Boolean(answer) && (run.purpose === "plan" || splitResult(answer).result !== "missing");

function awaitsSubagents(turn) {
  if (!turn) return false;
  const last = Date.parse((turn.items.at(-1) ?? turn.prompt).time);
  return turn.subagents.some(({ closes }) => last <= closes && Date.now() < closes + timeToWake);
}

async function collect(run, bot, patient) {
  if (!run.switched_from && !isFree(bot) && bot.status !== "offline") return;
  const canWake = !run.switched_from && isFree(bot);
  if (canWake && hasOpenSubagents(run)) return;
  const turn = await turnFor(run, bot);
  if (canWake && awaitsSubagents(turn)) return;
  const answer = answerOf(turn);
  if (patient && !run.switched_from && !isComplete(run, answer)) return;
  if (answer) {
    await keepAnswer(run, answer);
    return;
  }
  await failRun(run.id, problemWith(run, turn));
}

async function stop(run, bot, patient) {
  const turn = await turnFor(run, bot);
  const answer = answerOf(turn);
  const busy = isBusy(readBot(bot.name));
  if (answer && (!turn.current || !busy || run.switched_from)) {
    await keepAnswer(run, answer);
    return;
  }
  const reachable = Boolean(bot.address) && !run.switched_from;
  const running = reachable && busy && Boolean(turn?.current);
  const undecided = reachable && (!turn || (turn.current && !turn.items.length));
  if (!running && undecided && patient) return;
  if (running) await interruptBot(bot, () => turn.items.at(-1) ?? turn.prompt);
  await endStoppedRun(run.id);
}

export const taskSteps = { deliver, collect, stop };
