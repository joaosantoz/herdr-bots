import { query } from "./database.js";
import { agentOf } from "./team.js";
import { hasConversation } from "./transcript.js";
import { userWroteSince } from "./turns.js";

const timeOfUser = 3600000;

export const readOpenConversations = () => query`
  select id, 'conversation' as kind, bot, state, terminal, run, created_at from bot_conversations where state in ('restarting', 'starting') order by id`;

export async function needsConversation(run, bot) {
  const [{ opened, is_own, switched, tried }] = await query`
    select (select created_at from bot_conversations where bot = ${bot.name} and state <> 'failed' order by id desc limit 1) as opened,
      (select run = cast(${String(run.id)} as integer) and not exists (select 1 from task_runs where bot = opening.bot and id <> opening.run and sent_at >= opening.created_at)
        from bot_conversations as opening where bot = ${bot.name} and state <> 'failed' order by id desc limit 1) as is_own,
      (select max(created_at) from bot_switches where bot = ${bot.name}) as switched,
      (select max(sent_at) from task_runs where task = ${String(run.task)} and bot = ${bot.name} and id < cast(${String(run.id)} as integer)) as tried`;
  if (is_own || (tried && tried >= (opened ?? "") && tried >= (switched ?? ""))) return false;
  const agent = await agentOf(bot.name);
  if (await userWroteSince(agent, bot, new Date(Date.now() - timeOfUser))) return false;
  return hasConversation(agent, bot);
}

export async function openForRun(run, bot) {
  if (await needsConversation(run, bot)) await query`insert into bot_conversations (bot, agent, run, state) values (${bot.name}, ${await agentOf(bot.name)}, ${String(run.id)}, 'open')`;
}

export async function openForNextRun(bot) {
  const [run] = await query`
    select id, task from task_runs where bot = ${bot.name} and state = 'waiting' and task not in (select task from held_tasks)
      and not exists (select 1 from room_deliveries join room_messages on room_messages.id = message_id
        where bot = ${bot.name} and state = 'waiting' and room_messages.created_at < task_runs.created_at) order by id limit 1`;
  if (run) await openForRun(run, bot);
}

export async function claimConversation(run, terminal) {
  const [claimed] = await query`
    insert into bot_conversations (bot, agent, run, state, terminal) select bot, coalesce((select agent from bots where name = task_runs.bot), 'claude'), id, 'restarting', ${terminal} from task_runs
      where id = ${String(run.id)} and state = 'waiting' and bot = ${run.bot} and bot not in (select bot from occupied_bots) and bot not in (select bot from restarting_bots)
        and task not in (select task from held_tasks) and not exists (select 1 from delivery_pauses) returning id, bot, run, state, terminal`;
  return claimed ?? null;
}

export const forgetConversation = ({ id }) => query`delete from bot_conversations where id = ${String(id)} and state = 'restarting'`;

export async function changeConversation({ id }, from, to) {
  const [changed] = await query`update bot_conversations set state = ${to} where id = ${String(id)} and state = ${from} returning id`;
  return Boolean(changed);
}

export async function hasFailed(run) {
  return (await query`select 1 from task_runs where id = ${String(run)} and state = 'failed'`).length > 0;
}

export const failConversationOf = (run) => query`update bot_conversations set state = 'failed' where run = ${String(run)}`;

export const forgetConversations = (bot) => query`delete from bot_conversations where bot = ${bot}`;
