import { checking, setShared, shared } from "herdr";
import { query } from "./database.js";
import { readSkills, skillProblem } from "./skills.js";
import { readBot } from "./team.js";

export const taskMarker = /^\[task #(\d+)\] (.+)/;

const changes = () => shared("bots.tasksVersion") ?? 0;

export const tasksVersion = () => `${changes()} ${JSON.stringify(shared("bots.agents") ?? {})}`;

export const announce = () => setShared("bots.tasksVersion", changes() + 1);

export const markedRun = (text) => Number(text.match(taskMarker)?.[1] ?? 0);

export const markedTitle = (text) => text.match(taskMarker)?.[2] ?? null;

export const mostCheckReturns = 3;

export const isHeld = (task) => task.run_state === "waiting" && task.waits_for.length > 0;

export const isWithBot = (task) => ["sending", "sent", "stopping", "planned"].includes(task.run_state);

export function columnOf(task, bot) {
  if (task.state !== "doing") return task.state;
  if (task.run_state === "failed" || task.skill_problem) return "attention";
  if (task.run_state === "stopping") return "doing";
  if (isHeld(task)) return "todo";
  if (task.run_state === "planned") return task.plan || task.trouble ? "attention" : "doing";
  if (bot.status === "blocked") return "attention";
  if (task.run_state === "waiting" && bot.status === "offline") return "attention";
  return "doing";
}

async function withSkillProblems(tasks) {
  const startable = tasks.filter((task) => task.skill && task.state !== "done" && !isWithBot(task));
  const bots = [...new Set(startable.map((task) => task.bot))].map(readBot);
  const found = new Map(await Promise.all(bots.map(async (bot) => [bot.name, { agent: bot.agent, skills: await readSkills(bot) }])));
  return tasks.map((task) => {
    if (!startable.includes(task)) return { ...task, skill_problem: null };
    const { agent, skills } = found.get(task.bot);
    return { ...task, skill_problem: skillProblem(agent, task.skill, skills) };
  });
}

export async function readTasks() {
  const tasks = await query`
  select tasks.id, title, substr(details, 1, 400) as details, tasks.bot, tasks.state, tasks.created_at as time, last.state as run_state, last.problem,
    coalesce(last.ended_at, last.created_at, tasks.created_at) as since,
    (select substr(reply, 1, 400) from kept_answers where task = tasks.id order by id desc limit 1) as reply,
    case when last.state = 'failed' then substr(last.reply, 1, 400) end as unfinished_answer,
    (select count(*) from task_runs where task = tasks.id and state = 'failed' and sent_at is not null
      and id > coalesce((select max(id) from task_runs where task = tasks.id and state in ('answered', 'delegated')), 0)) as failed_attempts,
    delegations.id as delegation, delegation_runs.purpose,
    (select count(*) from check_returns where task = tasks.id and exists (select 1 from check_returns where run = last.id)) as check_return,
    case when last.state = 'planned' and delegations.state = 'plan' then (select json_group_array(json_object('bot', bot, 'title', title, 'details', details, 'skill', skill, 'done_when', coalesce(done_when, ''),
        'waits_for', (select json_group_array(needs) from (select needs from delegation_item_needs as needed where needed.delegation = item.delegation and needed.position = item.position order by needs))))
      from (select * from delegation_items left join delegation_item_skills using (delegation, position) left join delegation_item_conditions using (delegation, position) where delegation = delegations.id order by position) as item) end as plan,
    (select coalesce(max(coalesce(round, 1)), 0) from subtasks left join subtask_rounds using (task) where delegation = delegations.id) + (delegations.state = 'plan') as round,
    (select count(*) from subtasks join tasks as part on part.id = subtasks.task join delegations as round on round.id = delegation where round.task = tasks.id) as parts,
    (select count(*) from subtasks join tasks as part on part.id = subtasks.task join delegations as round on round.id = delegation where round.task = tasks.id and part.state = 'done') as parts_done,
    exists (select 1 from epics where task = tasks.id union all select 1 from delegations as round where round.task = tasks.id) as is_epic,
    (select origin.task from subtasks join delegations as origin on origin.id = delegation where subtasks.task = tasks.id) as epic,
    (select json_group_array(json_object('id', needed.id, 'title', needed.title, 'bot', needed.bot)) from task_needs join tasks as needed on needed.id = needs
      where task_needs.task = tasks.id and needed.state <> 'done') as waits_for,
    (select json_object('bot', part.bot, 'title', part.title, 'state', case when part.state = 'todo' and part_run.state = 'failed' then 'todo' else part_run.state end,
      'unfinished', case when part.state = 'doing' and part_run.reply is not null then part_run.problem end)
      from subtasks join tasks as part on part.id = subtasks.task join task_runs as part_run on part_run.id = (select max(id) from task_runs where task = part.id)
      where delegation = delegations.id and delegations.state <> 'plan' and (part.state = 'todo' or (part.state = 'doing' and part_run.state = 'failed')) order by position limit 1) as trouble,
    (select parent.title from subtasks join delegations as origin on origin.id = delegation join tasks as parent on parent.id = origin.task
      where subtasks.task = tasks.id) as parent,
    coalesce((select skill from task_skills where task = tasks.id), '') as skill,
    coalesce((select done_when from task_conditions where task = tasks.id), '') as done_when
  from tasks left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
    left join delegation_runs on run = last.id left join delegations on delegations.id = delegation_runs.delegation
  order by coalesce(last.ended_at, tasks.created_at) desc, tasks.id desc`;
  return withSkillProblems(tasks.map((task) => ({ ...task, plan: JSON.parse(task.plan), trouble: JSON.parse(task.trouble), waits_for: JSON.parse(task.waits_for), is_epic: Boolean(task.is_epic) })));
}

export async function readTask(id) {
  const [task] = await query`
    select tasks.id, title, details, tasks.bot, tasks.state, last.state as run_state, last.problem,
      (select reply from kept_answers where task = tasks.id order by id desc limit 1) as reply,
      case when last.state = 'failed' then last.reply end as unfinished_answer,
      coalesce((select skill from task_skills where task = tasks.id), '') as skill,
      coalesce((select done_when from task_conditions where task = tasks.id), '') as done_when,
      coalesce((select command from task_checks where task = tasks.id), '') as check_command,
      coalesce((select folder from task_checks where task = tasks.id), '') as check_folder
    from tasks left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
    where tasks.id = ${String(id)}`;
  if (!task) throw new Error("This task no longer exists");
  return task;
}

export async function createTask({ title, details, bot, skill = "", done_when = "", check_command = "", check_folder = "", is_epic = false }) {
  await query`
    begin immediate;
    insert into tasks (title, details, bot, state) values (${title}, ${details}, ${bot}, 'todo');
    insert into task_skills (task, skill) values (last_insert_rowid(), ${skill});
    insert into task_conditions (task, done_when) select max(id), ${done_when} from tasks;
    insert into task_checks (task, command, folder) select max(id), ${check_command}, ${check_folder} from tasks where ${check_command} <> '' having max(id) is not null;
    insert into epics (task) select max(id) from tasks where ${String(is_epic)} = 'true' having max(id) is not null;
    commit;`;
  announce();
}

export async function changeTask(id, { title, details, bot, skill = "", done_when = "", check_command = "", check_folder = "" }) {
  const [changed] = await query`
    begin immediate;
    update task_runs set bot = ${bot} where task = ${String(id)} and state = 'waiting';
    insert or replace into task_skills (task, skill) select id, ${skill} from tasks
      where id = ${String(id)} and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned'));
    insert or replace into task_conditions (task, done_when) select id, ${done_when} from tasks
      where id = ${String(id)} and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned'));
    delete from task_checks where task = ${String(id)}
      and not exists (select 1 from task_runs where task = ${String(id)} and state in ('sending', 'sent', 'stopping', 'planned'));
    insert or ignore into task_checks (task, command, folder) select id, ${check_command}, ${check_folder} from tasks
      where id = ${String(id)} and ${check_command} <> '' and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned'));
    update tasks set title = ${title}, details = ${details}, bot = ${bot}
      where id = ${String(id)} and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned')) returning id;
    commit;`;
  announce();
  if (!changed) throw new Error("The bot has this task now. Stop it first");
}

const readNeededResult = (id) => query`
  select 1 from subtasks join tasks on tasks.id = subtasks.task join delegations on delegations.id = delegation
  where subtasks.task = ${String(id)} and tasks.state = 'done' and (delegations.state in ('plan', 'working')
    or exists (select 1 from delegation_runs join task_runs on task_runs.id = run where delegation = delegations.id and purpose = 'final' and task_runs.state in ('waiting', 'sending', 'sent')))`;

export async function deleteTask(id) {
  if ((await readNeededResult(id)).length) throw new Error("The epic still needs this result");
  const [deleted] = await query`
    begin immediate;
    delete from tasks where id = ${String(id)}
      and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned')) returning id;
    delete from task_runs where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from run_reminders where run not in (select id from task_runs);
    delete from task_skills where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_checks where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from check_returns where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from epics where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_needs where ${String(id)} in (task, needs) and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_conditions where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    commit;`;
  announce();
  if (!deleted) throw new Error("The bot has this task now. Stop it first");
}

export async function startTask(id, from, comment = "") {
  const [started] = await query`
    begin immediate;
    insert into task_runs (task, bot, state, comment)
      select id, bot, 'waiting', trim(coalesce(
        (select last.comment from task_runs as last where last.id = (select max(id) from task_runs where task = tasks.id) and last.state <> 'answered'), '') || char(10) || ${comment}, char(10))
      from tasks where id = ${String(id)} and state = ${from}
        and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'))
      returning id;
    insert or ignore into delegation_runs (run, delegation, purpose)
      select current.id, delegation, purpose from task_runs as current
        join task_runs as previous on previous.id = (select max(id) from task_runs where task = current.task and id < current.id)
        join delegation_runs on run = previous.id
      where current.task = ${String(id)} and current.state = 'waiting' and (${from} = 'doing' or (purpose = 'final' and previous.state <> 'answered'));
    update tasks set state = 'doing' where id = ${String(id)} and exists (select 1 from task_runs where task = tasks.id and state = 'waiting');
    commit;`;
  announce();
  return Boolean(started);
}

export async function moveTask(id, from, to) {
  await query`
    update tasks set state = ${to} where id = ${String(id)} and state = ${from}
      and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'))`;
  announce();
}

export async function stopTask(id) {
  await query`
    begin immediate;
    create temp table rejected as select run, delegation from delegation_runs join task_runs on task_runs.id = run join delegations on delegations.id = delegation
      where delegations.task = ${String(id)} and delegations.state = 'plan' and task_runs.state = 'planned' and delegation in (select delegation from subtasks);
    update delegation_runs set purpose = 'final' where run in (select run from rejected);
    update delegations set state = 'ended' where id in (select delegation from rejected);
    update task_runs set ended_at = coalesce(ended_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), state = case when state in ('waiting', 'planned') then 'stopped' else 'stopping' end
      where state in ('waiting', 'sending', 'sent', 'planned') and (task = ${String(id)}
        or task in (select subtasks.task from subtasks join delegations on delegations.id = delegation where delegations.task = ${String(id)} and state = 'working'));
    update tasks set state = 'todo' where id = ${String(id)} and state = 'doing'
      and (select state from task_runs where task = tasks.id order by id desc limit 1) = 'stopped';
    update tasks set state = 'todo' where state = 'doing'
      and id in (select subtasks.task from subtasks join delegations on delegations.id = delegation where delegations.task = ${String(id)} and state = 'working')
      and (select state from task_runs where task = tasks.id order by id desc limit 1) in ('stopped', 'failed');
    update delegations set state = 'ended' where task = ${String(id)} and state = 'working';
    commit;`;
  announce();
}

export const readOpenRuns = () => query`
  select id, task, 'task' as kind, bot, state, sent_at, task_runs.created_at,
    (select previous from bot_switches where bot_switches.bot = task_runs.bot and bot_switches.created_at >= task_runs.sent_at order by bot_switches.id limit 1) as switched_from,
    delegation, purpose, run_reminders.created_at as reminded_at, answer as reminded_answer
  from task_runs left join delegation_runs on delegation_runs.run = task_runs.id left join run_reminders on run_reminders.run = task_runs.id where state in ('waiting', 'sending', 'sent', 'stopping')
    and (state <> 'waiting' or task not in (select task from held_tasks)) order by id`;

export async function readRuns(bot) {
  if (checking()) return [];
  return query`
    select task_runs.id, title, sent_at as start, coalesce(ended_at, '9999') as end from task_runs join tasks on tasks.id = task
    where task_runs.bot = ${bot} and sent_at is not null order by task_runs.id desc limit 50`;
}

export async function claimRun(run) {
  const [claimed] = await query`
    update task_runs set state = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(run.id)} and bot = ${run.bot} and state = 'waiting' and bot not in (select bot from busy_bots) and task not in (select task from held_tasks) returning id`;
  if (!claimed) return null;
  announce();
  const [request] = await query`
    select title, details, current.comment, previous.bot as previous_bot, previous.reply as previous_reply,
      (select problem from task_runs where task = tasks.id and id < current.id and sent_at is not null
        and (state in ('answered', 'delegated') or problem is not null) order by id desc limit 1) as last_problem,
      coalesce((select skill from task_skills where task = tasks.id), '') as skill,
      coalesce((select done_when from task_conditions where task = tasks.id), '') as done_when,
      exists (select 1 from subtasks where task = tasks.id) as belongs_to_epic,
      (select json_group_array(json_object('bot', bot, 'title', title, 'reply', reply, 'marked_by_user', marked_by_user))
        from (select task_results.* from task_needs join task_results on task_results.task = needs where task_needs.task = tasks.id order by needs)) as needed_results
    from task_runs as current join tasks on tasks.id = current.task
    left join kept_answers as previous on previous.id = (select max(id) from kept_answers where task = current.task)
    where current.id = ${String(run.id)}`;
  return { ...request, needed_results: JSON.parse(request.needed_results) };
}

export async function markSent(id) {
  await query`update task_runs set state = 'sent' where id = ${String(id)} and state = 'sending'`;
  announce();
}

export async function claimReminder(id, answer) {
  const [claimed] = await query`
    insert or ignore into run_reminders (run, answer) select id, ${answer} from task_runs where id = ${String(id)} and state in ('sending', 'sent')
    returning (select title from tasks where id = (select task from task_runs where id = run)) as title`;
  announce();
  return claimed ?? null;
}

export async function finishRun(id, reply) {
  await query`
    begin immediate;
    update tasks set state = 'done' where id = (select task from task_runs where id = ${String(id)} and state in ('sending', 'sent', 'stopping'));
    update task_runs set state = 'answered', reply = ${reply}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where id = ${String(id)} and state in ('sending', 'sent', 'stopping');
    commit;`;
  announce();
}

export async function leaveUnfinished(id, reply, problem) {
  await query`
    begin immediate;
    update tasks set state = 'todo' where id = (select task from task_runs where id = ${String(id)} and state = 'stopping');
    update task_runs set state = case state when 'stopping' then 'stopped' else 'failed' end, reply = ${reply}, problem = ${problem},
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state in ('sending', 'sent', 'stopping');
    commit;`;
  announce();
}

export async function returnToBot(id, reply, problem) {
  const [returned] = await query`
    begin immediate;
    create temp table returned as select id, task, bot, comment from task_runs where id = ${String(id)} and state in ('sending', 'sent')
      and (select count(*) from check_returns where task = task_runs.task) < ${String(mostCheckReturns)};
    update task_runs set state = 'failed', reply = ${reply}, problem = ${problem}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id in (select id from returned);
    insert into task_runs (task, bot, state, comment) select task, bot, 'waiting', comment from returned;
    insert into check_returns (run, task) select last_insert_rowid(), task from returned;
    insert into delegation_runs (run, delegation, purpose) select (select max(run) from check_returns), delegation, purpose from delegation_runs where run in (select id from returned);
    select id from returned;
    commit;`;
  announce();
  return Boolean(returned);
}

export async function failRun(id, problem) {
  await query`
    update task_runs set state = 'failed', problem = ${problem}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(id)} and state in ('sending', 'sent')`;
  announce();
}

export async function failUnsentRun(id, problem) {
  await query`
    update task_runs set state = 'failed', problem = ${problem}, sent_at = null, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(id)} and state = 'sending'`;
  announce();
}

export async function failRunsOf(bot) {
  await query`
    update task_runs set state = 'failed', problem = 'The agent changed before the end', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where bot = ${bot} and state in ('sending', 'sent')`;
  announce();
}

export async function endStoppedRun(id) {
  await query`
    begin immediate;
    update tasks set state = 'todo' where id = (select task from task_runs where id = ${String(id)} and state = 'stopping');
    update task_runs set state = 'stopped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state = 'stopping';
    commit;`;
  announce();
}
