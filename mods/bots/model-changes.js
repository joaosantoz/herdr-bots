import { loadChoices } from "./choices.js";
import { query } from "./database.js";
import { agentNames } from "./team.js";

export const readOpenChanges = () => query`
  select id, 'model' as kind, bot, state, terminal, label, created_at from model_changes
  where state in ('waiting', 'restarting', 'starting') and (state <> 'waiting' or not exists (select 1 from delivery_pauses)) order by state = 'waiting', id`;

export const readBotsWithWorkBehindChanges = () => query`
  select bot from room_deliveries where state = 'waiting' and bot in (select bot from changing_bots) and not exists (select 1 from delivery_pauses)
  union select bot from task_runs where state = 'waiting' and bot in (select bot from changing_bots) and task not in (select task from held_tasks)
    and not exists (select 1 from delivery_pauses)`;

export async function claimChange({ id }, terminal) {
  const [claimed] = await query`
    update model_changes set state = 'restarting', terminal = ${terminal}
    where id = ${String(id)} and state = 'waiting' and bot not in (select bot from occupied_bots) and not exists (select 1 from delivery_pauses) returning id`;
  return Boolean(claimed);
}

export const returnToLine = ({ id }) => query`
  begin immediate;
  update model_changes set terminal = null, state = case
      when exists (select 1 from model_changes as newer where newer.bot = model_changes.bot and newer.state = 'waiting') then 'replaced'
      when author_kind = 'bot' and not exists (select 1 from bot_permissions where bot_permissions.bot = author and permission = 'models') then 'dropped'
      else 'waiting' end
    where id = ${String(id)} and state = 'restarting';
  update model_changes set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state in ('replaced', 'dropped') and ended_at is null;
  commit;`;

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
  where id = ${String(id)} and state in ('waiting', 'restarting', 'starting')`;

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

export const readChanges = (bot) => query`
  select id, agent, author_kind, author, reason, state, problem, model, effort, label, previous_model, previous_effort, previous_label, created_at, ended_at from model_changes
  where bot = ${bot} and state in ('waiting', 'restarting', 'starting', 'applied') order by state = 'applied', id desc limit 30`;

export async function cancelChange({ id }) {
  const [canceled] = await query`
    update model_changes set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state = 'waiting' returning id`;
  return canceled ? null : "It was too late to cancel this change.";
}

export async function undoChange({ id, agent, previous_label }) {
  const [undone] = await query`
    begin immediate;
    create temp table undone as select id, bot, agent, previous_model, previous_effort, previous_label from model_changes as last
      where id = ${String(id)} and state = 'applied' and agent = coalesce((select agent from bots where name = last.bot), 'claude')
        and exists (select 1 from bot_models where bot_models.bot = last.bot and bot_models.agent = last.agent and bot_models.model = last.model and bot_models.effort = last.effort)
        and not exists (select 1 from model_changes as newer where newer.bot = last.bot and newer.agent = last.agent and newer.state = 'applied' and newer.id > last.id)
        and not exists (select 1 from model_changes as later where later.bot = last.bot and (later.state in ('restarting', 'starting') or (later.state = 'waiting' and later.author_kind = 'user')));
    create temp table refused as select id from undone where exists (select 1 from agent_models where agent_models.agent = undone.agent)
      and not exists (select 1 from agent_models where agent_models.agent = undone.agent and model = previous_model and effort = previous_effort);
    update model_changes set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where state = 'waiting' and bot in (select bot from undone where id not in (select id from refused));
    insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state)
      select bot, agent, 'user', 'Undo', previous_model, previous_effort, previous_label, 'waiting' from undone where id not in (select id from refused);
    select id in (select id from refused) as is_refused from undone;
    commit;`;
  if (!undone) return "The model changed again, so there is nothing to undo here.";
  return undone.is_refused ? `${agentNames[agent]} no longer offers ${previous_label || "Default"}. Choose another model.` : null;
}
