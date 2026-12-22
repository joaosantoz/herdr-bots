import { hc } from "herdr";
import { instructionsFor, receivePlan } from "./delegations.js";
import { markedDelivery } from "./rooms.js";
import { readSkills, skillProblem, skillRequest } from "./skills.js";
import { claimRun, endStoppedRun, failRun, finishRun, markSent, markedRun } from "./tasks.js";
import { agentOf, interruptBot, isBusy, isFree, readBot } from "./team.js";
import { readAgent } from "./transcript.js";

const usualLines = 400;
const mostLines = 2000;
const longestReply = 6000;

const ownInstructions = (run) => [`(You are ${run.bot}. This task comes from the user's board. Your final answer to this message is kept on the card, so end with the result.)`];

export function promptFor(run, request, instructions = ownInstructions(run)) {
  return [
    `[task #${run.id}] ${request.title}`,
    request.skill && skillRequest(request.skill),
    request.details,
    request.previous_reply && `Earlier result, from ${request.previous_bot}:\n${request.previous_reply.slice(0, longestReply).toWellFormed()}`,
    request.comment && `The user sent this task back with a comment:\n${request.comment}`,
    ...instructions,
  ].filter(Boolean).join("\n\n");
}

function startsAnotherTurn(item, previous) {
  if (item.received) return previous?.kind === "reply";
  if (item.kind !== "mine") return false;
  return !item.queued || Boolean(markedRun(item.text) || markedDelivery(item.text));
}

const sentSecond = (run) => Math.floor(Date.parse(run.sent_at) / 1000) * 1000;

export function turnIn(items, run) {
  const start = items.findLastIndex((item) => item.kind === "mine" && markedRun(item.text) === run.id && Date.parse(item.time) >= sentSecond(run));
  if (start < 0) return null;
  const following = items.slice(start + 1);
  const end = following.findIndex((item, index) => startsAnotherTurn(item, following[index - 1]));
  const own = end < 0 ? following : following.slice(0, end);
  const last = own.at(-1);
  return { prompt: items[start], items: own, current: end < 0, answer: last?.kind === "reply" ? last.text.trim() : "" };
}

async function readTurn(run, bot) {
  const agent = run.switched_from ?? (await agentOf(bot.name));
  const items = await readAgent(agent, bot, usualLines);
  const turn = turnIn(items, run);
  if (turn || !items.length || Date.parse(items[0].time) < sentSecond(run)) return turn;
  return turnIn(await readAgent(agent, bot, mostLines), run);
}

async function problemWithSkill(name, skill) {
  if (!skill) return null;
  const bot = { ...readBot(name), agent: await agentOf(name) };
  return skillProblem(bot.agent, skill, await readSkills(bot)) && `Not sent: the skill ${skill} was not found`;
}

async function deliver(run, bot) {
  const instructions = run.purpose ? await instructionsFor(run) : undefined;
  const claimed = await claimRun(run);
  if (!claimed) return;
  const request = { ...claimed, skill: run.purpose === "plan" ? "" : claimed.skill };
  if (instructions === null) {
    await failRun(run.id, `No bot reports to ${run.bot}`);
    return;
  }
  const problem = await problemWithSkill(run.bot, request.skill);
  if (problem) {
    await failRun(run.id, problem);
    return;
  }
  const result = await hc(["send", "--json", "--", bot.address, promptFor(run, request, instructions)]);
  if (result.code === 0) {
    await markSent(run.id);
    return;
  }
  await failRun(run.id, "May not have arrived. Check the conversation");
}

function problemWith(run, turn) {
  if (run.switched_from) return "The agent changed before the end";
  if (turn) return "Stopped without a final answer";
  return "No answer was found. Check the conversation";
}

async function keepAnswer(run, answer) {
  if (run.purpose !== "plan") {
    await finishRun(run.id, answer);
    return;
  }
  if (run.state === "stopping") {
    await endStoppedRun(run.id);
    return;
  }
  await receivePlan(run, answer);
}

async function collect(run, bot, patient) {
  if (!run.switched_from && !isFree(bot) && bot.status !== "offline") return;
  const turn = await readTurn(run, bot);
  if (turn?.answer) {
    await keepAnswer(run, turn.answer);
    return;
  }
  if (patient && !run.switched_from) return;
  await failRun(run.id, problemWith(run, turn));
}

async function stop(run, bot, patient) {
  const turn = await readTurn(run, bot);
  const busy = isBusy(readBot(bot.name));
  if (turn?.answer && (!turn.current || !busy || run.switched_from)) {
    await keepAnswer(run, turn.answer);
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
