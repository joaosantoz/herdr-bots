import { loadChoices } from "./choices.js";
import { query } from "./database.js";

export const readOpenChanges = () => query`
  select id, 'model' as kind, bot, state, terminal, label, created_at from model_changes
  where state in ('waiting', 'restarting', 'starting') and (state <> 'waiting' or not exists (select 1 from delivery_pauses)) order by state = 'waiting', id`;

export const readChanges = (bot) => query`
  select id, agent, author_kind, author, reason, previous_label, label, state, problem, created_at, ended_at from model_changes where bot = ${bot} order by id desc`;

export async function claimChange({ id }, terminal) {
  const [claimed] = await query`
    update model_changes set state = 'restarting', terminal = ${terminal}
    where id = ${String(id)} and state = 'waiting' and bot not in (select bot from busy_bots) and not exists (select 1 from delivery_pauses) returning id`;
  return Boolean(claimed);
}

export const returnToLine = ({ id }) => query`
  update model_changes set terminal = null, state = iif(exists (select 1 from model_changes as newer where newer.bot = model_changes.bot and newer.state = 'waiting'), 'replaced', 'waiting'),
    ended_at = iif(exists (select 1 from model_changes as newer where newer.bot = model_changes.bot and newer.state = 'waiting'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), null)
  where id = ${String(id)} and state = 'restarting'`;

async function save({ id }, from, to) {
  const [saved] = await query`
    begin immediate;
    create temp table saved as select id, bot, agent, model, effort, label from model_changes
      where id = ${String(id)} and state = ${from} and (${from} <> 'waiting' or not exists (select 1 from delivery_pauses));
    update model_changes set state = ${to}, ended_at = iif(${to} = 'applied', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), null),
      previous_model = coalesce((select model from bot_models where bot_models.bot = model_changes.bot and bot_models.agent = model_changes.agent), ''),
      previous_effort = coalesce((select effort from bot_models where bot_models.bot = model_changes.bot and bot_models.agent = model_changes.agent), ''),
      previous_label = coalesce((select label from bot_models where bot_models.bot = model_changes.bot and bot_models.agent = model_changes.agent), '')
      where id in (select id from saved);
    insert or replace into bot_models (bot, agent, model, effort, label) select bot, agent, model, effort, label from saved;
    select id from saved;
    commit;`;
  await loadChoices();
  return Boolean(saved);
}

export const saveForNextStart = (change) => save(change, "waiting", "applied");

export const saveBeforeStart = (change) => save(change, "restarting", "starting");

export const endChange = ({ id }, state, problem = null) => query`
  update model_changes set state = ${state}, problem = nullif(${problem ?? ""}, ''), ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  where id = ${String(id)} and state in ('restarting', 'starting')`;

export async function saveChoiceOfUser(bot, agent, { model, effort, label }) {
  await query`
    begin immediate;
    update model_changes set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where bot = ${bot} and state in ('waiting', 'restarting');
    insert into model_changes (bot, agent, author_kind, reason, previous_model, previous_effort, previous_label, model, effort, label, state, ended_at)
      select ${bot}, ${agent}, 'user', '', coalesce(model, ''), coalesce(effort, ''), coalesce(label, ''), ${model}, ${effort}, ${label}, 'applied', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      from (select 1) left join bot_models on bot = ${bot} and agent = ${agent} where coalesce(model, '') <> ${model} or coalesce(effort, '') <> ${effort};
    insert or replace into bot_models (bot, agent, model, effort, label) values (${bot}, ${agent}, ${model}, ${effort}, ${label});
    commit;`;
  await loadChoices();
}

export const forgetChanges = (bot) => query`delete from model_changes where bot = ${bot}`;
