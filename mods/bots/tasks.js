import { checking, setShared, shared } from "herdr";
import { callIn } from "./calls.js";
import { refuseUnknownValues } from "./card-fields.js";
import { inNameOrder } from "./categories.js";
import { query } from "./database.js";
import { readSkills, skillProblem } from "./skills.js";
import { readBot } from "./team.js";

export const taskMarker = /^\[task #(\d+)\] (.+)/;

export const noticeMarker = /^\[board notice\]/;

const changes = () => shared("bots.tasksVersion") ?? 0;

export const tasksVersion = () => `${changes()} ${JSON.stringify(shared("bots.agents") ?? {})}`;

export const announce = () => setShared("bots.tasksVersion", changes() + 1);

export const markedRun = (text) => Number(text.match(taskMarker)?.[1] ?? 0);

export const markedTitle = (text) => text.match(taskMarker)?.[2] ?? null;

export const mostCheckReturns = 3;

export const isHeld = (task) => task.run_state === "waiting" && task.waits_for.length > 0;

export const opensBot = (task) => task.run_state === "waiting" && Boolean(task.is_from_bot);

export const isWithBot = (task) => ["sending", "sent", "stopping", "planned"].includes(task.run_state);

export function columnOf(task, bot) {
  if (task.state !== "doing") return task.state;
  if (task.run_state === "failed" || task.skill_problem) return "attention";
  if (task.run_state === "stopping") return "doing";
  if (isHeld(task)) return "todo";
  if (task.run_state === "planned") return task.plan || task.trouble ? "attention" : "doing";
  if (bot.status === "blocked") return "attention";
  if (task.run_state === "waiting" && bot.status === "offline" && !opensBot(task)) return "attention";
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
  select tasks.id, (select key from card_keys where card_keys.task = tasks.id) as key, title, substr(details, 1, 400) as details, tasks.bot, tasks.state, tasks.created_at as time, last.state as run_state, last.problem,
    coalesce(last.ended_at, last.created_at, tasks.created_at) as since,
    (select substr(reply, 1, 400) from kept_answers where task = tasks.id order by id desc limit 1) as reply,
    case when last.state = 'failed' then substr(last.reply, 1, 400) end as unfinished_answer,
    (select count(*) from task_runs where task = tasks.id and state = 'failed' and sent_at is not null
      and id > coalesce((select max(id) from task_runs where task = tasks.id and state in ('answered', 'delegated')), 0)) as failed_attempts,
    delegations.id as delegation, delegation_runs.purpose,
    (select count(*) from check_returns where task = tasks.id and exists (select 1 from check_returns where run = last.id)) as check_return,
    case when last.state = 'planned' and delegations.state = 'plan' then (select json_group_array(json_object('bot', bot, 'title', title, 'details', details, 'skill', skill, 'done_when', coalesce(done_when, ''),
        'waits_for', json((select json_group_array(needs) from (select needs from delegation_item_needs as needed where needed.delegation = item.delegation and needed.position = item.position order by needs)))))
      from (select * from delegation_items left join delegation_item_skills using (delegation, position) left join delegation_item_conditions using (delegation, position) where delegation = delegations.id order by position) as item) end as plan,
    (select coalesce(max(coalesce(round, 1)), 0) from subtasks left join subtask_rounds using (task) where delegation = delegations.id) + (delegations.state = 'plan') as round,
    (select count(*) from subtasks join tasks as part on part.id = subtasks.task join delegations as round on round.id = delegation where round.task = tasks.id) as parts,
    (select count(*) from subtasks join tasks as part on part.id = subtasks.task join delegations as round on round.id = delegation where round.task = tasks.id and part.state = 'done') as parts_done,
    exists (select 1 from epics where task = tasks.id union all select 1 from delegations as round where round.task = tasks.id) as is_epic,
    exists (select 1 from bot_cards where task = tasks.id) as is_from_bot, card_places.position,
    (select origin.task from subtasks join delegations as origin on origin.id = delegation where subtasks.task = tasks.id) as epic,
    (select json_group_array(json_object('id', needed.id, 'title', needed.title, 'bot', needed.bot)) from task_needs join tasks as needed on needed.id = needs
      where task_needs.task = tasks.id and needed.state <> 'done') as waits_for,
    (select json_object('bot', part.bot, 'title', part.title, 'state', case when part.state in ('backlog', 'todo') and part_run.state = 'failed' then 'todo' else part_run.state end,
      'unfinished', case when part.state = 'doing' and part_run.reply is not null then part_run.problem end)
      from subtasks join tasks as part on part.id = subtasks.task join task_runs as part_run on part_run.id = (select max(id) from task_runs where task = part.id)
      where delegation = delegations.id and delegations.state <> 'plan' and (part.state in ('backlog', 'todo') or (part.state = 'doing' and part_run.state = 'failed')) order by position limit 1) as trouble,
    (select parent.title from subtasks join delegations as origin on origin.id = delegation join tasks as parent on parent.id = origin.task
      where subtasks.task = tasks.id) as parent,
    coalesce((select skill from task_skills where task = tasks.id), '') as skill,
    coalesce((select substr(done_when, 1, 400) from task_conditions where task = tasks.id), '') as done_when, coalesce(priority, '') as priority, coalesce(type, '') as type,
    coalesce((select project from card_projects where task = tasks.id), '') as project, moved.author as moved_by, moved.created_at as moved_at
  from tasks left join card_fields on card_fields.task = tasks.id left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
    left join delegation_runs on delegation_runs.run = last.id left join delegations on delegations.id = delegation_runs.delegation
    left join card_places on card_places.task = tasks.id
    left join task_changes as moved on tasks.state = 'done' and moved.id = (select max(id) from task_changes where task = tasks.id and field = 'column')
  order by coalesce(last.ended_at, tasks.created_at) desc, tasks.id desc`;
  return withSkillProblems(tasks.map((task) => ({ ...task, plan: JSON.parse(task.plan), trouble: JSON.parse(task.trouble), waits_for: JSON.parse(task.waits_for), is_epic: Boolean(task.is_epic) })));
}

export async function readLastChange() {
  const [last] = await query`select (select coalesce(max(id), 0) from task_changes) || ' ' || (select coalesce(max(id), 0) from model_changes) as work,
    (select coalesce(max(id), 0) from bot_messages) as message, exists (select 1 from bot_orders where state in ('waiting', 'working')) as has_orders,
    (select coalesce(max(id), 0) || ' ' || coalesce(max(changed_at), '') || ' ' || coalesce(max(removed_at), '') from team_notes) as notes`;
  return last;
}

export async function readTask(id) {
  const [task] = await query`
    select tasks.id, (select key from card_keys where card_keys.task = tasks.id) as key, title, details, tasks.bot, tasks.state, last.state as run_state, last.problem,
      (select reply from kept_answers where task = tasks.id order by id desc limit 1) as reply,
      case when last.state = 'failed' then last.reply end as unfinished_answer,
      coalesce((select skill from task_skills where task = tasks.id), '') as skill,
      coalesce((select done_when from task_conditions where task = tasks.id), '') as done_when,
      coalesce((select priority from card_fields where task = tasks.id), '') as priority, coalesce((select type from card_fields where task = tasks.id), '') as type,
      coalesce((select project from card_projects where task = tasks.id), '') as project,
      coalesce((select command from task_checks where task = tasks.id), '') as check_command,
      coalesce((select folder from task_checks where task = tasks.id), '') as check_folder
    from tasks left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
    where tasks.id = ${String(id)}`;
  if (!task) throw new Error("This task no longer exists");
  return task;
}

export async function readProjects(besides) {
  const projects = await query`select distinct project from card_projects where task <> ${String(besides ?? 0)}`;
  return projects.map(({ project }) => project).sort(inNameOrder);
}

export async function createTask({ title, details, bot, skill = "", done_when = "", check_command = "", check_folder = "", project = "", priority = "", type = "", is_epic = false }) {
  refuseUnknownValues({ priority, type });
  await query`
    begin immediate;
    insert into tasks (title, details, bot, state) values (${title}, ${details}, ${bot}, 'todo');
    insert into task_skills (task, skill) values (last_insert_rowid(), ${skill});
    insert into task_conditions (task, done_when) select max(id), ${done_when} from tasks;
    insert into task_checks (task, command, folder) select max(id), ${check_command}, ${check_folder} from tasks where ${check_command} <> '' having max(id) is not null;
    insert into card_fields (task, priority, type) select max(id), ${priority}, ${type} from tasks where ${priority + type} <> '' having max(id) is not null;
    insert into card_projects (task, project) select max(id), ${project} from tasks where ${project} <> '' having max(id) is not null;
    insert into epics (task) select max(id) from tasks where ${String(is_epic)} = 'true' having max(id) is not null;
    insert into task_changes (task, author_kind, field) select max(id), 'user', 'created' from tasks;
    insert into task_changes (task, author_kind, field, value) select max(id), 'user', 'approval', 'user' from tasks where ${String(is_epic)} = 'false' having max(id) is not null;
    commit;`;
  announce();
}

export async function changeTask(id, changes) {
  refuseUnknownValues(changes);
  const [changed] = await query`
    begin immediate;
    create temp table free as select id from tasks where id = ${String(id)}
      and not exists (select 1 from task_runs where task = tasks.id and state in ('sending', 'sent', 'stopping', 'planned'));
    create temp table edited as
      with card as (select tasks.*, coalesce(skill, '') as skill, coalesce(done_when, '') as done_when, coalesce(command, '') as check_command, coalesce(folder, '') as check_folder,
          coalesce(priority, '') as priority, coalesce(type, '') as type,
          coalesce((select project from card_projects where task = tasks.id), '') as project
        from tasks left join task_skills on task_skills.task = id left join task_conditions on task_conditions.task = id left join task_checks on task_checks.task = id left join card_fields on card_fields.task = id where id in free)
      select card.id as task, key as field, value,
        case key when 'title' then title when 'details' then details when 'bot' then bot when 'skill' then skill when 'done_when' then done_when when 'check_command' then check_command when 'check_folder' then check_folder when 'priority' then priority when 'type' then card.type when 'project' then project end as previous
      from card, json_each(${JSON.stringify(changes)});
    delete from edited where previous = value;
    insert into task_changes (task, author_kind, field, previous, value) select task, 'user', field, previous, value from edited;
    update tasks set title = coalesce((select value from edited where field = 'title'), title), details = coalesce((select value from edited where field = 'details'), details),
      bot = coalesce((select value from edited where field = 'bot'), bot) where id in (select task from edited);
    update task_runs set bot = (select value from edited where field = 'bot') where state = 'waiting' and task in (select task from edited where field = 'bot');
    insert or replace into task_skills (task, skill) select task, value from edited where field = 'skill';
    insert or replace into task_conditions (task, done_when) select task, value from edited where field = 'done_when';
    insert or ignore into task_checks (task, command, folder) select distinct task, '', '' from edited where field in ('check_command', 'check_folder');
    update task_checks set command = coalesce((select value from edited where field = 'check_command'), command), folder = coalesce((select value from edited where field = 'check_folder'), folder)
      where task in (select task from edited);
    delete from task_checks where command = '' and task in (select task from edited);
    insert or ignore into card_fields (task) select distinct task from edited where field in ('priority', 'type');
    update card_fields set priority = coalesce((select value from edited where field = 'priority'), priority), type = coalesce((select value from edited where field = 'type'), type)
      where task in (select task from edited);
    delete from card_projects where task in (select task from edited where field = 'project');
    insert into card_projects (task, project) select task, value from edited where field = 'project' and value <> '';
    select id from free;
    commit;`;
  announce();
  if (!changed) throw new Error("The bot has this task now. Stop it first");
}

export async function approveTask(id, { title, details, done_when }) {
  const [approved] = await query`
    begin immediate;
    insert into task_changes (task, author_kind, field, value) select tasks.id, 'user', 'approval', 'user' from tasks where tasks.id = ${String(id)}
      and title = ${title} and details = ${details} and coalesce((select done_when from task_conditions where task_conditions.task = tasks.id), '') = ${done_when} returning id;
    commit;`;
  announce();
  if (!approved) throw new Error("The card changed, and now you see the new text. Read it, and then approve it");
}

export async function takeBackApproval(id) {
  await query`
    insert into task_changes (task, author_kind, field, value) select tasks.id, 'user', 'approval', 'none' from tasks where tasks.id = ${String(id)}
      and (select value from task_changes as given where given.task = tasks.id and given.field = 'approval' order by given.id desc limit 1) <> 'none'`;
  announce();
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
    insert into task_changes (task, author_kind, field) select task, 'user', 'needs' from task_needs where needs = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_needs where ${String(id)} in (task, needs) and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_conditions where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_changes where task = ${String(id)} and not exists (select 1 from tasks where id = ${String(id)});
    delete from task_places where task not in (select id from tasks);
    delete from start_notices where change not in (select id from task_changes);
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
    insert into task_changes (task, author_kind, field, previous, value, note, run)
      select task, 'user', 'column', ${from}, 'doing', nullif(${comment}, ''), id from task_runs where changes() > 0 and id = last_insert_rowid();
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
  const [moved] = await query`
    begin immediate;
    update tasks set state = ${to} where id = ${String(id)} and state = ${from}
      and not (${to} = 'backlog' and (id in (select task from epics) or id in (select task from delegations)))
      and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'))
      returning id;
    insert into task_changes (task, author_kind, field, previous, value) select id, 'user', 'column', ${from}, ${to} from tasks where changes() > 0 and id = ${String(id)};
    commit;`;
  announce();
  return Boolean(moved);
}

export async function placeTask(id, from, to, side, neighbor) {
  const [placed] = await query`
    begin immediate;
    create temp table moved as select tasks.id, 0.5 + case when ${side} = 'after' and line is not null then line
        else coalesce((select max(above.line) from card_lines as above where above.place = ${to} and above.task <> tasks.id and (above.is_here or above.chosen_by_user) and (card_places.line is null or above.line < card_places.line)), 0) end as line
      from tasks left join card_places on place = ${to} and task = cast(${String(neighbor ?? 0)} as integer)
      where tasks.id = ${String(id)} and tasks.state = ${from} and ${to} in ('backlog', 'todo')
        and (card_places.task is not null or ${String(neighbor ?? 0)} = '0')
        and tasks.id not in (select task from epics) and tasks.id not in (select task from delegations)
        and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'));
    insert or replace into task_places (task, place, position, chosen_by_user)
      select task, ${to}, row_number() over (order by line), chosen_by_user
      from (select task, line, chosen_by_user from card_lines where place = ${to} and task <> cast(${String(id)} as integer) union all select id, line, 1 from moved) where exists (select 1 from moved);
    insert into task_changes (task, author_kind, field, previous, value) select id, 'user', iif(${from} = ${to}, 'order', 'column'), iif(${from} = ${to}, null, ${from}), ${to} from moved;
    update tasks set state = ${to} where id in (select id from moved);
    select id from moved;
    commit;`;
  announce();
  return Boolean(placed);
}

export async function stopTask(id) {
  await query`
    begin immediate;
    create temp table rejected as select run, delegation from delegation_runs join task_runs on task_runs.id = run join delegations on delegations.id = delegation
      where delegations.task = ${String(id)} and delegations.state = 'plan' and task_runs.state = 'planned' and delegation in (select delegation from subtasks);
    update delegation_runs set purpose = 'final' where run in (select run from rejected);
    update delegations set state = 'ended' where id in (select delegation from rejected);
    create temp table affected as select id from tasks where state = 'doing' and (id = ${String(id)}
      or id in (select subtasks.task from subtasks join delegations on delegations.id = delegation where delegations.task = ${String(id)} and state = 'working'));
    insert into task_changes (task, author_kind, field, value, run) select task, 'user', 'stop', bot, id from task_runs where state in ('sending', 'sent') and task in affected;
    update task_runs set ended_at = coalesce(ended_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), state = case when state in ('waiting', 'planned') then 'stopped' else 'stopping' end
      where state in ('waiting', 'sending', 'sent', 'planned') and (task = ${String(id)}
        or task in (select subtasks.task from subtasks join delegations on delegations.id = delegation where delegations.task = ${String(id)} and state = 'working'));
    update tasks set state = 'todo' where id = ${String(id)} and state = 'doing'
      and (select state from task_runs where task = tasks.id order by id desc limit 1) = 'stopped';
    update tasks set state = 'todo' where state = 'doing'
      and id in (select subtasks.task from subtasks join delegations on delegations.id = delegation where delegations.task = ${String(id)} and state = 'working')
      and (select state from task_runs where task = tasks.id order by id desc limit 1) in ('stopped', 'failed');
    insert into task_changes (task, author_kind, field, previous, value, note, run)
      select id, 'user', 'column', 'doing', 'todo', 'Stopped', (select max(id) from task_runs where task = tasks.id) from tasks where state = 'todo' and id in affected;
    update delegations set state = 'ended' where task = ${String(id)} and state = 'working';
    commit;`;
  announce();
}

export const readOpenRuns = () => query`
  select id, task, 'task' as kind, bot, state, sent_at, task_runs.created_at,
    (select previous from bot_switches where bot_switches.bot = task_runs.bot and bot_switches.created_at >= task_runs.sent_at order by bot_switches.id limit 1) as switched_from,
    task in (select task from bot_cards) as is_from_bot, delegation, purpose, run_reminders.created_at as reminded_at, answer as reminded_answer
  from task_runs left join delegation_runs on delegation_runs.run = task_runs.id left join run_reminders on run_reminders.run = task_runs.id where state in ('waiting', 'sending', 'sent', 'stopping')
    and (state <> 'waiting' or (task not in (select task from held_tasks) and task_runs.bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses))) order by id`;

export async function readRuns(bot, read = query) {
  if (checking()) return [];
  return read`
    select task_runs.id, title, sent_at as start, coalesce(ended_at, '9999') as end from task_runs join tasks on tasks.id = task
    where task_runs.bot = ${bot} and sent_at is not null order by task_runs.id desc limit 50`;
}

export async function canBeSent(id) {
  const [ready] = await query`select 1 from task_runs where id = ${String(id)} and state = 'waiting' and task not in (select task from held_tasks) and bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses)`;
  return Boolean(ready);
}

export async function claimRun(run) {
  const [claimed] = await query`
    update task_runs set state = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(run.id)} and bot = ${run.bot} and state = 'waiting' and bot not in (select bot from occupied_bots) and bot not in (select bot from restarting_bots) and task not in (select task from held_tasks)
      and not exists (select 1 from delivery_pauses)
      and not exists (select 1 from messages_in_line where messages_in_line.bot = task_runs.bot and messages_in_line.created_at < task_runs.created_at) returning id`;
  if (!claimed) return null;
  announce();
  const [request] = await query`
    select (select label from card_keys where card_keys.task = tasks.id) as card, (select key from card_keys where card_keys.task = tasks.id) as key, title, details, current.comment, previous.bot as previous_bot, previous.reply as previous_reply,
      (select problem from task_runs where task = tasks.id and id < current.id and sent_at is not null
        and (state in ('answered', 'delegated') or problem is not null) order by id desc limit 1) as last_problem,
      coalesce((select skill from task_skills where task = tasks.id), '') as skill,
      coalesce((select done_when from task_conditions where task = tasks.id), '') as done_when,
      exists (select 1 from subtasks where task = tasks.id) as belongs_to_epic,
      (select json_group_object(field, bot) from card_writers where task = tasks.id) as written_by,
      (select json_object('kind', author_kind, 'name', author) from task_changes where task = tasks.id and field = 'created' order by id limit 1) as created_by,
      (select json_object('kind', author_kind, 'name', author) from task_changes where task = tasks.id and field = 'column' and run = current.id order by id limit 1) as started_by,
      (select json_group_array(json_object('name', author, 'fields', json(fields))) from (select author, json_group_array(distinct field) as fields from task_changes
        where task = tasks.id and author_kind = 'bot' and field in ('title', 'details', 'done_when', 'bot') group by author order by min(id))) as edited_by,
      (select json_group_array(json_object('name', author, 'text', note)) from (select author, note from task_changes where task = tasks.id and field = 'comment'
        and created_at >= coalesce((select max(sent_at) from task_runs where task = tasks.id and id < current.id and state = 'answered'), '') order by id)) as comments,
      (select group_concat(distinct author_kind) from task_changes where task = tasks.id and field = 'column' and value = 'doing' and note is not null and author_kind <> 'app'
        and run > coalesce((select max(id) from task_runs where task = tasks.id and id < current.id and state = 'answered'), 0)) as commented_by,
      (select json_group_array(json_object('bot', bot, 'title', title, 'title_writer', title_writer, 'reply', reply, 'is_marked', marked_by_user, 'moved_by', moved_by))
        from (select task_results.task, coalesce((select kept_answers.bot from kept_answers where kept_answers.task = task_results.task order by id desc limit 1), task_results.bot) as bot, title, reply, marked_by_user, (select card_writers.bot from card_writers where card_writers.task = task_results.task and field = 'title') as title_writer, (select author_kind from task_changes where task = task_results.task and field = 'column' order by id desc limit 1) as moved_by from task_needs join task_results on task_results.task = needs where task_needs.task = tasks.id order by needs)) as needed_results
    from task_runs as current join tasks on tasks.id = current.task
    left join kept_answers as previous on previous.id = (select max(id) from kept_answers where task = current.task)
    where current.id = ${String(run.id)}`;
  return { ...request, written_by: JSON.parse(request.written_by), created_by: JSON.parse(request.created_by), started_by: JSON.parse(request.started_by), edited_by: JSON.parse(request.edited_by), comments: JSON.parse(request.comments), needed_results: JSON.parse(request.needed_results) };
}

export async function markSent(id) {
  await query`
    begin immediate;
    update task_runs set state = 'sent' where id = ${String(id)} and state = 'sending';
    insert into task_changes (task, author_kind, field, value, run) select task, 'app', 'sent', bot, id from task_runs where changes() > 0 and id = ${String(id)};
    commit;`;
  announce();
}

export async function claimReminder(id, answer) {
  const [claimed] = await query`
    insert or ignore into run_reminders (run, answer) select id, ${answer} from task_runs where id = ${String(id)} and state in ('sending', 'sent')
    returning (select title from tasks where id = (select task from task_runs where id = run)) as title,
      (select bot from card_writers where task = (select task from task_runs where id = run) and field = 'title') as writer`;
  announce();
  return claimed ? { title: claimed.title, written_by: { title: claimed.writer } } : null;
}

export async function finishRun(id, reply) {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, field, previous, value, run) select task, 'app', 'column', 'doing', 'done', id from task_runs where id = ${String(id)} and state in ('sending', 'sent', 'stopping');
    update tasks set state = 'done' where id = (select task from task_runs where id = ${String(id)} and state in ('sending', 'sent', 'stopping'));
    create temp table called as select task, bot, ${callIn(reply) ?? ""} as text from task_runs where id = ${String(id)} and state in ('sending', 'sent') and ${callIn(reply) ?? ""} <> '';
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'card' and ended_at is null and (bot, target) in (select bot, cast(task as text) from called);
    insert or ignore into calls (bot, place, target, message, text) select bot, 'card', cast(task as text), ${String(id)}, text from called;
    update task_runs set state = 'answered', reply = ${reply}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where id = ${String(id)} and state in ('sending', 'sent', 'stopping');
    commit;`;
  announce();
}

export async function leaveUnfinished(id, reply, problem) {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, author, field, previous, value, note, run)
      select ended.task, coalesce(stop.author_kind, 'app'), coalesce(stop.author, ''), 'column', 'doing', 'todo', 'Stopped', ended.id
      from task_runs as ended left join task_changes as stop on stop.id = (select max(id) from task_changes where run = ended.id and field = 'stop')
      where ended.id = ${String(id)} and ended.state = 'stopping';
    insert into task_changes (task, author_kind, field, previous, value, note, run)
      select task, 'app', 'column', 'doing', 'attention', ${problem}, id from task_runs where id = ${String(id)} and state in ('sending', 'sent');
    update tasks set state = 'todo' where id = (select task from task_runs where id = ${String(id)} and state = 'stopping');
    create temp table called as select task, bot, ${callIn(reply) ?? ""} as text from task_runs where id = ${String(id)} and state in ('sending', 'sent') and ${callIn(reply) ?? ""} <> '';
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'card' and ended_at is null and (bot, target) in (select bot, cast(task as text) from called);
    insert or ignore into calls (bot, place, target, message, text) select bot, 'card', cast(task as text), ${String(id)}, text from called;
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
    insert into task_changes (task, author_kind, field, previous, value, note, run) select task, 'app', 'column', 'doing', 'doing', ${problem}, (select max(run) from check_returns) from returned;
    insert into delegation_runs (run, delegation, purpose) select (select max(run) from check_returns), delegation, purpose from delegation_runs where run in (select id from returned);
    select id from returned;
    commit;`;
  announce();
  return Boolean(returned);
}

export async function failRun(id, problem) {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, field, previous, value, note, run) select task, 'app', 'column', 'doing', 'attention', ${problem}, id from task_runs where id = ${String(id)} and state in ('sending', 'sent');
    update task_runs set state = 'failed', problem = ${problem}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(id)} and state in ('sending', 'sent');
    commit;`;
  announce();
}

export async function failUnsentRun(id, problem, from = "sending") {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, field, previous, value, note, run) select task, 'app', 'column', 'doing', 'attention', ${problem}, id from task_runs where id = ${String(id)} and state = ${from};
    update task_runs set state = 'failed', problem = ${problem}, sent_at = null, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(id)} and state = ${from};
    commit;`;
  announce();
}

export async function failRunsOf(bot, problem = "The agent changed before the end") {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, field, previous, value, note, run) select task, 'app', 'column', 'doing', 'attention', ${problem}, id from task_runs where bot = ${bot} and state in ('sending', 'sent');
    update task_runs set state = 'failed', problem = ${problem}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where bot = ${bot} and state in ('sending', 'sent');
    commit;`;
  announce();
}

export async function endStoppedRun(id) {
  await query`
    begin immediate;
    insert into task_changes (task, author_kind, author, field, previous, value, note, run)
      select ended.task, coalesce(stop.author_kind, 'app'), coalesce(stop.author, ''), 'column', 'doing', 'todo', 'Stopped', ended.id
      from task_runs as ended left join task_changes as stop on stop.id = (select max(id) from task_changes where run = ended.id and field = 'stop')
      where ended.id = ${String(id)} and ended.state = 'stopping';
    update tasks set state = 'todo' where id = (select task from task_runs where id = ${String(id)} and state = 'stopping');
    update task_runs set state = 'stopped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and state = 'stopping';
    commit;`;
  announce();
}
