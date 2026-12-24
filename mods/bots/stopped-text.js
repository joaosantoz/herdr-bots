import { hc } from "herdr";
import { canReadBox } from "./draft.js";
import { forgetSent, sentTo } from "./sent-texts.js";
import { readItems } from "./turns.js";
import { holdStopped, mayHoldStopped, releaseStopped } from "./unsent-text.js";

const longestTurn = 86400000;
const running = new Map();

const startOfSecond = (time) => Math.floor(time / 1000) * 1000;

const isRequest = (item) => item.kind === "mine" || Boolean(item.received);

async function hasAnswered(bot) {
  const sent = sentTo(bot);
  const since = new Date(startOfSecond(sent[0]?.time ?? Date.now() - longestTurn));
  const items = (await readItems(bot.agent, bot, since)).filter((item) => !item.aside && !item.problem);
  if (!items.length || isRequest(items.at(-1)) || sent.at(-1)?.isCommand) return false;
  const times = sent.filter(({ isCommand }) => !isCommand).map(({ time }) => startOfSecond(time));
  return times.every((time, index) => items.filter((item) => isRequest(item) && Date.parse(item.time) >= time).length >= times.length - index);
}

export const isStopping = (name) => running.has(name);

export function sayBoxIsClean(name) {
  if (isStopping(name)) return;
  forgetSent(name);
  releaseStopped(name);
}

function finish(bot, stop) {
  stop.count -= 1;
  if (stop.count > 0) return;
  running.delete(bot.name);
  if (stop.holds) holdStopped(bot);
  if (!stop.holds && !stop.wasHeld) releaseStopped(bot.name);
}

export async function stopTurn(bot, ...options) {
  const interrupt = () => hc(["interrupt", "--json", ...options, "--", bot.address]);
  if (canReadBox(bot)) return { result: await interrupt(), mayHaveText: false };
  const stop = running.get(bot.name) ?? { count: 0, wasHeld: mayHoldStopped(bot.name), holds: false };
  running.set(bot.name, stop);
  stop.count += 1;
  holdStopped(bot);
  try {
    const result = await interrupt();
    const mayHaveText = result.code === 0 && !(await hasAnswered(bot).catch(() => false));
    stop.holds ||= mayHaveText;
    return { result, mayHaveText };
  } finally {
    finish(bot, stop);
  }
}
