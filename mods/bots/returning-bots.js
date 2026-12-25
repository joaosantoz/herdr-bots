import { notify } from "herdr";
import { undoableBirth } from "./birth.js";
import { endCallsOf } from "./calls.js";
import { query } from "./database.js";
import { loadKept, moveAside } from "./former-bots.js";
import { HeldNames } from "./held-names.js";
import { loadExtraFolders } from "./extra-folders.js";
import { acceptFolders, identityOf } from "./known-folders.js";
import { endMessagesOf } from "./messages.js";
import { forgetOrders } from "./bot-orders.js";
import { forgetChanges } from "./model-changes.js";
import { adoptMessages, keepOutgoing, outgoingQueues } from "./outgoing.js";
import { forgetPermissions, loadPermissions } from "./permissions.js";
import { abandonMessages, readMessages } from "./phone-files.js";
import { failDeliveriesOf, failWaitingDeliveriesOf } from "./rooms.js";
import { forgetConversations } from "./task-conversations.js";
import { failRunsOf, failUnsentRun } from "./tasks.js";
import { botsRoot, forgetAgent, hasTerminal, savedAgentOf } from "./team.js";
import { shownName } from "./names.js";

const longestAnswer = 30000;

const answering = new HeldNames(longestAnswer);

export async function sameBots(names) {
  await Promise.all(names.map(async (name) => adoptMessages(name, await identityOf(`${botsRoot()}/${name}`))));
  await acceptFolders(names);
}

async function leaveUndelivered(name) {
  const runs = await query`select id from task_runs where bot = ${name} and state = 'waiting'`;
  for (const { id } of runs) await failUnsentRun(id, `Not sent: it was waiting for the bot that had the name ${name} before`, "waiting");
  await failRunsOf(name, "A new bot took the name before the end");
  await failWaitingDeliveriesOf(name);
  await failDeliveriesOf(name);
  await endMessagesOf(name);
  await endCallsOf(name);
  await query`insert or ignore into start_notices (change, reason, bot, state) select change, reason, bot, 'sent' from card_news where bot = ${name}`;
  await abandonMessages((await readMessages()).filter((message) => message.bot === name));
}

async function forgetWork(name, messages) {
  keepOutgoing(name, (message) => !messages.includes(message));
  await leaveUndelivered(name);
  await forgetPermissions(name);
  await forgetChanges(name);
  await forgetOrders(name);
  await forgetConversations(name);
  await forgetAgent(name);
  await Promise.all([loadKept(), loadPermissions(), loadExtraFolders()]);
  await acceptFolders([name]);
}

export async function newBot(name) {
  if (hasTerminal(name)) throw new Error(`A terminal named ${name} is still open. Close it, then choose New bot.`);
  const messages = outgoingQueues()[name] ?? [];
  const agent = await savedAgentOf(name);
  const undoBirth = await undoableBirth(`${botsRoot()}/${name}`);
  try {
    await moveAside(name, { ...(agent && { agent }), ...(messages.length && { messages }) });
  } catch (error) {
    await undoBirth();
    throw error;
  }
  try {
    await forgetWork(name, messages);
  } catch (error) {
    throw new Error(`Press New bot again to finish: ${error.message}`);
  }
}

async function answer(names, work) {
  if (names.some((name) => answering.has(name))) return;
  const release = answering.hold(names);
  try {
    await work();
  } catch (error) {
    notify({ title: `Couldn't save your answer about ${names.map(shownName).join(", ")}`, body: error.message, level: "error" });
  } finally {
    release();
  }
}

export const answerSame = (names) => answer(names, () => sameBots(names));

export const answerNew = (name) => answer([name], () => newBot(name));
