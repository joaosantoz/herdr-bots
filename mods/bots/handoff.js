import { hc, notify, setShared, shared } from "herdr";
import { whileHeld } from "./bot-lock.js";
import { readChoice, sameChoice } from "./choices.js";
import { closeTerminal, closingOf, endOfClosing, forgetClosing } from "./closings.js";
import { query } from "./database.js";
import { checkVersion, endDevinAnyway, outlivesNotice, outlivesTerminal, restartAnyway } from "./devin-process.js";
import { refuseUnknown } from "./known-folders.js";
import { saveChoiceOfUser } from "./model-changes.js";
import { quotedText, shortQuote } from "./quotes.js";
import { failDeliveriesOf } from "./rooms.js";
import { failRunsOf } from "./tasks.js";
import { agentNames, isBusy, pressStop, readBot, restartBot, saveAgent, warnOfEarlierDevin } from "./team.js";
import { readAgent, readTranscript } from "./transcript.js";
import { withoutKeys } from "./typed-text.js";
import { canSendTo, isHeldByText } from "./unsent-text.js";
import { shownName } from "./names.js";

const longestHistory = 12000;
const longestMessage = 2000;
const longestQuoteInHistory = 300;

const handoffs = () => shared("bots.handoffs") ?? {};

export const awaitsHandoff = (name) => Boolean(handoffs()[name]);

function finish(name) {
  const { [name]: _finished, ...others } = handoffs();
  setShared("bots.handoffs", others);
}

async function switchAgent(bot, agent, fresh) {
  await query`insert into bot_switches (bot, previous, agent) values (${bot.name}, ${bot.agent}, ${agent})`;
  await saveAgent(bot.name, agent);
  setShared("bots.handoffs", { ...handoffs(), [bot.name]: { previous: bot.agent, fresh } });
}

async function save(bot, agent, choice) {
  const fresh = agent === "droid" && !sameChoice(choice, readChoice(bot.name, agent));
  await saveChoiceOfUser(bot.name, agent, choice);
  if (fresh || agent !== bot.agent) await switchAgent(bot, agent, fresh);
}

async function reopen(bot) {
  await restartBot({ ...bot, address: null }, closingOf(bot.name)?.label);
  forgetClosing(bot.name);
}

async function change(bot, agent, choice, anyway) {
  await refuseUnknown(bot.name);
  if (anyway) restartAnyway(bot, null);
  if (bot.address && agent === "devin") await checkVersion();
  if (!anyway && (await outlivesTerminal(bot))) throw new Error(outlivesNotice(bot.name));
  if (!bot.address && bot.agent === "devin" && agent !== "devin") await warnOfEarlierDevin(bot);
  if (bot.status === "working") await pressStop(bot);
  const problem = bot.address && (await closeTerminal(bot, { choice: { ...choice, agent } }));
  if (problem) throw new Error(problem);
  try {
    await save(bot, agent, choice);
  } catch (error) {
    if (bot.address) await reopen(bot);
    throw error;
  }
  if (isBusy(bot)) await Promise.all([failDeliveriesOf(bot.name), failRunsOf(bot.name)]);
  if (bot.address) await reopen({ ...bot, agent });
}

export async function changeBot({ name }, agent, choice, anyway = false) {
  await endOfClosing(name);
  try {
    await whileHeld(name, () => change(readBot(name), agent, choice, anyway));
  } finally {
    if (anyway) endDevinAnyway(name);
  }
}

function historyLine(bot, item) {
  if (item.kind === "event") return `(${item.title}${item.failed ? ": failed" : ""})`;
  const text = item.text.length > longestMessage ? `${item.text.slice(0, longestMessage).toWellFormed()}…` : item.text;
  if (item.quote) return `User: ${quotedText(shortQuote(item.quote, longestQuoteInHistory))}\n\n${text}`;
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

async function missedItems(bot, fresh) {
  const [last] = await query`
    select (select max(created_at) from bot_switches where bot = ${bot.name} and previous = ${bot.agent}) as left_at,
      (select max(created_at) from bot_conversations where bot = ${bot.name} and state <> 'failed') as opened`;
  const items = await readTranscript(bot, 400, readAgent);
  return items.filter((item) => (fresh || item.time > (last.left_at ?? "")) && item.time >= (last.opened ?? "") && !item.switched);
}

export async function deliverHandoff(bot) {
  if (isHeldByText(bot.name)) return;
  const { previous, fresh } = handoffs()[bot.name];
  try {
    const items = await missedItems(bot, fresh);
    if (items.some((item) => item.kind !== "event")) {
      if (!(await canSendTo(bot))) return;
      const result = await hc(["send", "--json", "--", bot.address, withoutKeys(handoffText(bot, previous, items))]);
      if (result.code !== 0) throw new Error(result.stderr.trim());
    }
  } catch (error) {
    notify({ title: `${shownName(bot.name)} may not have received the last messages`, body: error.message, level: "error" });
  }
  finish(bot.name);
}
