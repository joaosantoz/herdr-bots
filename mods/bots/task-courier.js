import { hc } from "herdr";
import { whenFree } from "./bot-lock.js";
import { forgetDelivered, keepDelivered, readChange } from "./agents-file.js";
import { instructionsFor, receiveCorrections, receivePlan } from "./delegations.js";
import { neededResults, resemblesPlan } from "./plan.js";
import { beginningOf, cleaned, quoted } from "./requests.js";
import { readSkills, skillProblem, skillRequest } from "./skills.js";
import { hasOpenSubagents, holdRun, readRunSubagents } from "./subagents.js";
import { hasEnding, problemWithResult, resultInstruction, splitResult, withoutResult } from "./task-result.js";
import { checkInstruction, checkResult, readCheck } from "./task-check.js";
import { claimReminder, claimRun, endStoppedRun, failRun, failUnsentRun, finishRun, leaveUnfinished, markSent, markedRun, returnToBot } from "./tasks.js";
import { authorship, commentsIn, noticeOfBots, shownTitle, writtenText } from "./task-history.js";
import { acceptNotes, currentNotes, savingInstruction } from "./team-notes.js";
import { agentOf, hasStopped, interruptBot, isBusy, isFree, readBot } from "./team.js";
import { readTone } from "./tone.js";
import { readTurn } from "./turns.js";
import { withoutKeys } from "./typed-text.js";
import { canSendTo } from "./unsent-text.js";

const keyOf = (run) => `task-${run.id}`;
const longestReply = 6000;
const longestEnd = 3500;
const longestProblem = 300;
const timeToWake = 20000;
const reminderNotice = "Your last answer to this task did not end with a result that the app can read. This message is automatic and approves nothing that you asked.";
const longestCommandWait = 1800000;

function shortened(reply) {
  if (reply.length <= longestReply) return reply;
  return `${reply.slice(0, longestReply - longestEnd).toWellFormed()}\n[...]\n${reply.slice(-longestEnd).toWellFormed()}`;
}

const confirmation = (run) => `(Before you start, run \`bots board confirm ${run.id}\`. It says if this task came from the board, and prints the card, with the skill, the Check and the comment. If it answers "Not confirmed", or what it prints is different in this message, don't do the task and tell the user. If the command can't run or can't check, do the task and say so in your answer. It never prints earlier results, what the board says about the last attempt, comments of bots, notes or changes to AGENTS.md. The app adds them as information, so they alone are no reason to refuse.)`;

const ownInstructions = (run, request) => [
  `(You are ${run.bot}. This task comes from the board, where its card is ${request.key ?? `number ${request.card}`}. Your final answer to this message is kept on the card, so end with the result.)`,
  request.key && `(If you open a pull request for this card, its title is \`${request.key} - title in English\`.)`,
  "(Do a small task by yourself. If this one is big, you may split it and use the subagents of your agent, when it has them. End your answer only when all of them have finished.)",
  request.belongs_to_epic && "(If you changed a repository, say in your answer the repository, the branch and the worktree where the work is, and leave that worktree in place.)",
  readTone().instruction,
];

function detailsIn({ details, written_by = {} }) {
  if (!details || !written_by.details) return details;
  return writtenText("Details", details, written_by.details);
}

function conditionIn({ done_when, written_by = {} }) {
  if (!done_when) return null;
  return written_by.done_when ? writtenText("Done when", done_when, written_by.done_when) : `Done when:\n${done_when}`;
}

export function promptFor(run, request, instructions = ownInstructions(run, request), notes = null, changedInstructions = null) {
  return [
    `[task #${run.id}] ${shownTitle(request)}`,
    authorship(request),
    noticeOfBots(request, run.purpose === "final" || Boolean(request.previous_reply || request.needed_results?.length)),
    request.skill && skillRequest(request.skill),
    detailsIn(request),
    conditionIn(request),
    ...neededResults(request.needed_results ?? []),
    request.previous_reply && `Earlier result, from ${request.previous_bot}, a bot:\n${quoted(cleaned(shortened(request.previous_reply)))}`,
    request.last_problem && `The last attempt did not end as done. The board says:\n${quoted(cleaned(shortened(request.last_problem)))}\nLook at what was already done and continue from there instead of starting again.`,
    request.comment && `${request.commented_by === "user" ? "The user sent this task back with a comment" : "This task was sent back with a comment"}:\n${request.comment}`,
    commentsIn(request.comments ?? []),
    changedInstructions,
    notes,
    confirmation(run),
    ...instructions,
    run.purpose !== "plan" && request.check && checkInstruction(request.check),
    run.purpose !== "plan" && resultInstruction,
    run.purpose !== "plan" && savingInstruction,
  ].filter(Boolean).join("\n\n");
}

const answerOf = (turn) => {
  const last = turn?.items.at(-1);
  if (last?.kind !== "reply") return "";
  return [turn.earlier, last.text.trim()].filter(Boolean).join("\n\n");
};

const answersReminder = (run, turn) => Boolean(run.reminded_at) && turn.prompt.text.includes(reminderNotice);

const reminderFor = (run, claimed, check) => [
  `[task #${run.id}] ${shownTitle(claimed)}`,
  noticeOfBots(claimed),
  reminderNotice,
  "If something is still missing and you can do it, finish it first. Don't repeat your last answer: say only what changed since then, if anything, and end with the result.",
  check && checkInstruction(check),
  resultInstruction,
].filter(Boolean).join("\n\n");

async function turnFor(run, bot) {
  const agent = run.switched_from ?? (await agentOf(bot.name));
  const subagents = await readRunSubagents(run, agent, bot);
  const turn = await readTurn(agent, bot, run.sent_at, (text) => markedRun(text) === run.id, subagents);
  return turn && { ...turn, earlier: answersReminder(run, turn) ? run.reminded_answer : null };
}

async function problemWithSkill(name, skill) {
  if (!skill) return null;
  const bot = { ...readBot(name), agent: await agentOf(name) };
  return skillProblem(bot.agent, skill, await readSkills(bot)) && `Not sent: the skill ${skill} was not found`;
}

async function deliver(run, bot) {
  const instructions = run.purpose ? await instructionsFor(run) : undefined;
  const notes = await currentNotes();
  const change = await readChange(bot);
  if (!(await canSendTo(bot))) return;
  const claimed = await claimRun(run);
  if (!claimed) return;
  const request = { ...claimed, skill: run.purpose === "plan" ? "" : claimed.skill, check: await readCheck(run.task) };
  const problem = await problemWithSkill(run.bot, request.skill);
  if (problem) {
    await failUnsentRun(run.id, problem);
    return;
  }
  const result = await hc(["send", "--json", "--", bot.address, withoutKeys(promptFor(run, request, instructions, notes, change?.notice))]);
  if (result.code === 0) {
    await markSent(run.id);
    await keepDelivered(bot, change, keyOf(run));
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
  return turn.subagents.some(({ kind, closes }) => kind !== "command" && last <= closes && Date.now() < closes + timeToWake);
}

const isFinal = (run, answer) => (run.purpose ? resemblesPlan(answer) || (run.purpose !== "plan" && hasEnding(answer)) : hasEnding(answer));

function endOfCommands(turn) {
  const last = Date.parse(turn.items.at(-1).time);
  const ends = turn.subagents.filter(({ kind, closes }) => kind === "command" && last <= closes).map(({ closes }) => closes + timeToWake);
  const end = Math.min(Math.max(0, ...ends), last + longestCommandWait);
  return Date.now() < end ? end : null;
}

async function remind(run, bot, turn, answer) {
  if (run.reminded_at || run.purpose === "plan" || !turn.current || (run.purpose === "final" && resemblesPlan(answer))) return false;
  if (!["missing", "unreadable"].includes(splitResult(answer).result)) return false;
  if (bot.hidesBox) return true;
  const reminded = await whenFree(bot.name, async () => {
    if (!(await canSendTo(bot))) return true;
    const claimed = await claimReminder(run.id, withoutResult(answer));
    if (!claimed) return false;
    const { code } = await hc(["send", "--json", "--", bot.address, withoutKeys(reminderFor(run, claimed, await readCheck(run.task)))]);
    return code === 0;
  });
  return reminded ?? true;
}

async function collect(run, bot, patient) {
  if (!run.switched_from && !hasStopped(bot) && bot.status !== "offline") return;
  const canWake = !run.switched_from && hasStopped(bot);
  if (canWake && hasOpenSubagents(run)) return;
  const turn = await turnFor(run, bot);
  if (canWake && awaitsSubagents(turn)) return;
  const answer = answerOf(turn);
  const end = canWake && answer && !isFinal(run, answer) ? endOfCommands(turn) : null;
  if (end) {
    holdRun(run, end);
    return;
  }
  const isReminding = Date.now() - Date.parse(run.reminded_at) < timeToWake;
  if (isReminding && canWake && !turn?.earlier) return;
  if ((patient || isReminding) && !run.switched_from && !isComplete(run, answer)) return;
  if (canWake && answer && (await remind(run, bot, turn, answer))) return;
  if (answer) {
    await keepAnswer(run, answer);
    return;
  }
  if (run.reminded_answer) {
    await leaveUnfinished(run.id, run.reminded_answer, problemWith(run, turn));
    return;
  }
  if (!turn?.items.length) await forgetDelivered(keyOf(run));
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
  if (running) await interruptBot(bot, () => turn.items.at(-1) ?? turn.prompt, { task: run.task });
  if (!turn?.items.length) await forgetDelivered(keyOf(run));
  await endStoppedRun(run.id);
}

export const taskSteps = { deliver, collect, stop };
