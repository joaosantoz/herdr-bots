import { exec, hc, notify, setShared, shared } from "herdr";
import { isHeld } from "./bot-lock.js";
import { reasonIn } from "./bot-opener.js";
import { closingOf, endOfClosing } from "./closings.js";
import { query } from "./database.js";
import { outlivesTerminal } from "./devin-process.js";
import { shownName } from "./names.js";
import { terminalOf } from "./safe-restart.js";
import { failConversationOf } from "./task-conversations.js";
import { failRunsOf, failUnsentRun } from "./tasks.js";
import { appearance, pressStop, problemWithStart, readBot } from "./team.js";

const longestStop = 20000;

const stops = () => shared("bots.stopped") ?? {};

export const stopOf = (name) => (readBot(name).status === "offline" ? stops()[name] ?? null : null);

export function forgetStarted() {
  const kept = Object.entries(stops()).filter(([name, { address }]) => [null, undefined, address].includes(readBot(name).address));
  if (kept.length < Object.keys(stops()).length) setShared("bots.stopped", Object.fromEntries(kept));
}

const claimOrders = () => query`
  begin immediate;
  create temp table claimed as select id, bot, action, author, reason from bot_orders where state = 'waiting' and created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')
    and exists (select 1 from bot_permissions where bot_permissions.bot = author and permission = 'power');
  update bot_orders set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where state = 'waiting' and id not in (select id from claimed);
  update bot_orders set state = 'failed', note = 'Herdr closed before the end', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where state = 'working' and created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes');
  update bot_orders set state = 'working' where id in (select id from claimed);
  select * from claimed order by id;
  commit;`;

const endOrder = ({ id }, state, note) => query`
  update bot_orders set state = ${state}, note = ${note}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state = 'working'`;

export const readOrders = (name) => query`select id, action, author, reason, state, note, created_at from bot_orders where bot = ${name} and state in ('done', 'failed') order by id desc limit 5`;

export const forgetOrders = (name) => query`delete from bot_orders where bot = ${name} or (author = ${name} and state = 'waiting')`;

function noteOfStart(name) {
  const { status } = readBot(name);
  if (status === "blocked") return `${shownName(name)} is on, and waits for an answer of the user in its terminal.`;
  if (status === "starting") return `${shownName(name)} is on, but has not said that it is ready. Its terminal may have a question for the user.`;
  return `${shownName(name)} is on.`;
}

const isLatest = async ({ id, bot }) => !(await query`select 1 from bot_orders where bot = ${bot} and action = 'stop' and state <> 'dropped' and id > cast(${String(id)} as integer)`).length;

async function start(order) {
  const { bot: name } = order;
  await endOfClosing(name);
  const bot = readBot(name);
  if (bot.address) return `${shownName(name)} was already on.`;
  const problem = await problemWithStart(bot, () => isLatest(order));
  if (!(await isLatest(order))) throw new Error("A stop came after this start");
  if (problem) throw new Error(reasonIn(problem));
  return noteOfStart(name);
}

async function failWaiting(name, problem) {
  const waiting = await query`select id from task_runs where bot = ${name} and state = 'waiting' and task in (select task from bot_cards)`;
  for (const { id } of waiting) {
    await failConversationOf(id);
    await failUnsentRun(id, problem, "waiting");
  }
}

async function close(bot) {
  const outlives = await outlivesTerminal(bot).catch(() => true);
  if (bot.agent === "devin") await pressStop(bot, "--timeout", "3");
  const { code, stderr } = await hc(["kill", "--json", "--", bot.address]);
  if (code !== 0) throw new Error(stderr.trim());
  return { address: bot.address, outlives };
}

// It kills without waiting for the turn of the bot, because a stop can be an emergency. Then it waits for what was opening the bot, and closes that too.
// It asks hc, because the app can still show an old terminal, or not show a new one yet.
async function closeEvery(name) {
  const limit = Date.now() + longestStop;
  let closed = null;
  for (;;) {
    const isBeingOpened = isHeld(name) || Boolean(closingOf(name));
    const terminal = await terminalOf(readBot(name));
    if (terminal) closed = await close({ ...readBot(name), address: terminal.address });
    if (!terminal && !isBeingOpened) return { closed, isSure: true };
    if (Date.now() >= limit) return { closed, isSure: false };
    if (!terminal) await exec("sleep", ["0.2"]);
  }
}

async function stop({ bot: name, author, reason }) {
  const problem = `${shownName(author)}, a bot, asked to stop ${shownName(name)}: ${reason}`;
  await failWaiting(name, problem);
  const { closed, isSure } = await closeEvery(name);
  if (closed) {
    await appearance(name, null);
    setShared("bots.stopped", { ...stops(), [name]: { address: closed.address, author, reason, time: new Date().toISOString() } });
    notify({ title: `${shownName(author)} stopped ${shownName(name)}`, body: reason });
    await failRunsOf(name, problem);
  }
  if (!isSure) throw new Error("The app is still opening it or sending it something. Run bots list to see it, and try again");
  if (!closed) return `${shownName(name)} was already off.`;
  return closed.outlives ? `${shownName(name)} is off, but its Devin may go on working in the background.` : `${shownName(name)} is off.`;
}

const works = { start, stop };

async function follow(order) {
  try {
    await endOrder(order, "done", await works[order.action](order));
  } catch (error) {
    await endOrder(order, "failed", error.message);
  }
}

// The orders go on by themselves, so that a long one doesn't hold the next reading.
export async function followOrders() {
  (await claimOrders()).forEach(follow);
}
