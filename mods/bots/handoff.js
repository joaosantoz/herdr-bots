import { hc, notify, setShared, shared } from "herdr";
import { query } from "./database.js";
import { failDeliveriesOf } from "./rooms.js";
import { agentNames, saveAgent, startBot } from "./team.js";
import { readTranscript } from "./transcript.js";

const longestHistory = 12000;
const longestMessage = 2000;

const handoffs = () => shared("bots.handoffs") ?? {};

export const awaitsHandoff = (name) => Boolean(handoffs()[name]);

function finish(name) {
  const { [name]: _finished, ...others } = handoffs();
  setShared("bots.handoffs", others);
}

export async function changeAgent(bot, agent) {
  const previous = bot.agent;
  if (previous === agent) return;
  if (bot.status === "working") await hc(["interrupt", "--json", "--", bot.address]);
  if (bot.address) {
    const stopped = await hc(["kill", "--json", "--", bot.address]);
    if (stopped.code !== 0) throw new Error(stopped.stderr.trim());
  }
  await query`insert into bot_switches (bot, previous, agent) values (${bot.name}, ${previous}, ${agent})`;
  await saveAgent(bot.name, agent);
  await failDeliveriesOf(bot.name);
  setShared("bots.handoffs", { ...handoffs(), [bot.name]: previous });
  if (bot.address) await startBot({ ...bot, agent, address: null });
}

function historyLine(bot, item) {
  if (item.kind === "event") return `(${item.title}${item.failed ? ": failed" : ""})`;
  const text = item.text.length > longestMessage ? `${item.text.slice(0, longestMessage).toWellFormed()}…` : item.text;
  return `${item.kind === "mine" ? "User" : bot.name}: ${text}`;
}

export function handoffText(bot, previous, items) {
  const lines = items.map((item) => historyLine(bot, item));
  let length = 0;
  const kept = lines.reverse().filter((line) => {
    length += line.length;
    return length <= longestHistory;
  }).reverse();
  return [
    `[handoff ${agentNames[previous] ?? previous} to ${agentNames[bot.agent] ?? bot.agent}]`,
    `You are ${bot.name}, and you now continue work that was being done in this folder with another agent. Read AGENTS.md and MEMORY.md if they exist. Below is the end of the conversation so far. It is a record, not a new request: do not repeat or start any of it.`,
    kept.join("\n\n"),
    "Answer only: Ready.",
  ].join("\n\n");
}

async function missedItems(bot) {
  const [last] = await query`select max(created_at) as time from bot_switches where bot = ${bot.name} and previous = ${bot.agent}`;
  const items = await readTranscript(bot, 400);
  return items.filter((item) => item.time > (last?.time ?? "") && !item.switched);
}

export async function deliverHandoff(bot) {
  const previous = handoffs()[bot.name];
  try {
    const items = await missedItems(bot);
    if (items.some((item) => item.kind !== "event")) {
      const result = await hc(["send", "--json", "--", bot.address, handoffText(bot, previous, items)]);
      if (result.code !== 0) throw new Error(result.stderr.trim());
    }
  } catch (error) {
    notify({ title: `${bot.name} may not have received the last messages`, body: error.message, level: "error" });
  }
  finish(bot.name);
}
