import { query } from "./database.js";
import { reportsOf } from "./hierarchy.js";
import { currentManagers } from "./manager.js";
import { changedTexts, mostRounds, planInstructions, problemWithPlan, readPlan, resemblesPlan, resultInstructions } from "./plan.js";
import { loadProfiles, readDescribed } from "./profiles.js";
import { readSkills, skillProblem, subtaskSkill } from "./skills.js";
import { announce, endStoppedRun, failRun, leaveUnfinished } from "./tasks.js";
import { readBot } from "./team.js";
import { shownName } from "./names.js";

export const directReports = (manager) => reportsOf(currentManagers(), manager);

export const teamOf = (manager) => [manager, ...directReports(manager)];

export async function delegateTask(id) {
  const [delegated] = await query`
    begin immediate;
    insert into task_runs (task, bot, state, comment)
      select id, bot, 'waiting', coalesce((select last.comment from task_runs as last where last.id = (select max(id) from task_runs where task = tasks.id) and last.state <> 'answered'), '')
      from tasks where id = ${String(id)} and state = 'todo' and id not in (select task from subtasks)
        and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'))
      returning id;
    insert into task_changes (task, author_kind, field, previous, value, run) select task, 'user', 'column', 'todo', 'doing', id from task_runs where changes() > 0 and id = last_insert_rowid();
    insert into delegations (task, state)
      select id, 'plan' from tasks where id = ${String(id)} and state = 'todo' and exists (select 1 from task_runs where task = tasks.id and state = 'waiting');
    insert into delegation_runs (run, delegation, purpose)
      select task_runs.id, (select max(id) from delegations where task = tasks.id), 'plan' from task_runs join tasks on tasks.id = task
      where tasks.id = ${String(id)} and tasks.state = 'todo' and task_runs.state = 'waiting';
    update tasks set state = 'doing' where id = ${String(id)} and state = 'todo' and exists (select 1 from task_runs where task = tasks.id and state = 'waiting');
    commit;`;
  announce();
  if (!delegated) throw new Error("This epic can't be planned now");
}

export async function instructionsFor(run) {
  await loadProfiles();
  const reports = directReports(run.bot).map(readDescribed);
  if (run.purpose === "plan") return planInstructions(run.bot, reports);
  const results = await query`
    select coalesce((select kept_answers.bot from kept_answers where kept_answers.task = task_results.task order by id desc limit 1), task_results.bot) as bot, title, (select card_writers.bot from card_writers where card_writers.task = task_results.task and field = 'title') as title_writer, reply, marked_by_user as is_marked, (select author_kind from task_changes where task = task_results.task and field = 'column' order by id desc limit 1) as moved_by, coalesce(round, 1) as round
    from subtasks join task_results using (task) left join subtask_rounds using (task) where delegation = ${String(run.delegation)} order by position`;
  return resultInstructions(run.bot, results, reports);
}

async function openPlan(run, answer, subtasks) {
  await query`
    begin immediate;
    create temp table received as select ${String(run.delegation)} as delegation from task_runs where id = ${String(run.id)} and state in ('sending', 'sent');
    update delegations set state = 'plan' where id in (select delegation from received);
    update delegation_runs set purpose = 'plan' where run = ${String(run.id)} and delegation in (select delegation from received);
    delete from delegation_items where delegation in (select delegation from received);
    insert into delegation_items (delegation, position, bot, title, details)
      select delegation, key, value ->> 'bot', value ->> 'title', value ->> 'details' from received, json_each(${JSON.stringify(subtasks)});
    delete from delegation_item_skills where delegation in (select delegation from received);
    delete from delegation_item_conditions where delegation in (select delegation from received);
    insert into delegation_item_conditions (delegation, position, done_when)
      select delegation, key, value ->> 'done_when' from received, json_each(${JSON.stringify(subtasks)});
    delete from delegation_item_needs where delegation in (select delegation from received);
    insert into delegation_item_needs (delegation, position, needs)
      select delegation, item.key, needed.value from received, json_each(${JSON.stringify(subtasks)}) as item, json_each(item.value, '$.waits_for') as needed;
    insert into task_changes (task, author_kind, field, previous, value, note, run)
      select task, 'app', 'column', 'doing', 'attention', 'Plan ready to review', id from task_runs where id = ${String(run.id)} and state in ('sending', 'sent');
    update task_runs set state = 'planned', reply = ${answer}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where id = ${String(run.id)} and state in ('sending', 'sent');
    commit;`;
  announce();
}

export async function receivePlan(run, answer) {
  await loadProfiles();
  const { subtasks, problem } = readPlan(answer, run.bot, teamOf(run.bot));
  if (problem) {
    await failRun(run.id, problem);
    return;
  }
  await openPlan(run, answer, subtasks);
}

async function problemWithRounds(run) {
  const [{ round }] = await query`select coalesce(max(round), 1) as round from subtasks left join subtask_rounds using (task) where delegation = ${String(run.delegation)}`;
  return round < mostRounds ? null : `${shownName(run.bot)} sent another plan after ${mostRounds} rounds`;
}

export async function receiveCorrections(run, answer) {
  if (run.purpose !== "final" || !resemblesPlan(answer)) return false;
  if (run.state === "stopping") {
    await endStoppedRun(run.id);
    return true;
  }
  await loadProfiles();
  const plan = readPlan(answer, run.bot, teamOf(run.bot));
  const problem = plan.problem ?? (await problemWithRounds(run));
  if (problem) {
    await leaveUnfinished(run.id, answer, problem);
    return true;
  }
  await openPlan(run, answer, plan.subtasks);
  return true;
}

export async function savePlan(task, subtasks) {
  const [saved] = await query`
    begin immediate;
    create temp table open_plan as select id from delegations where id = ${String(task.delegation)} and state = 'plan'
      and exists (select 1 from delegation_runs join task_runs on task_runs.id = run where delegation = delegations.id and task_runs.state = 'planned');
    create temp view plan_items as select position, bot, title, details, coalesce(skill, '') as skill, coalesce(done_when, '') as done_when,
      (select json_group_array(needs) from (select needs from delegation_item_needs as needed where needed.delegation = item.delegation and needed.position = item.position order by needs)) as needs
      from delegation_items as item left join delegation_item_skills using (delegation, position) left join delegation_item_conditions using (delegation, position)
      where delegation in (select id from open_plan);
    create temp table earlier_items as select * from plan_items;
    delete from delegation_items where delegation in (select id from open_plan);
    insert into delegation_items (delegation, position, bot, title, details)
      select open_plan.id, key, value ->> 'bot', value ->> 'title', value ->> 'details' from open_plan, json_each(${JSON.stringify(subtasks)});
    delete from delegation_item_skills where delegation in (select id from open_plan);
    insert into delegation_item_skills (delegation, position, skill)
      select open_plan.id, key, value ->> 'skill' from open_plan, json_each(${JSON.stringify(subtasks)}) where value ->> 'skill' is not null;
    delete from delegation_item_conditions where delegation in (select id from open_plan);
    insert into delegation_item_conditions (delegation, position, done_when)
      select open_plan.id, key, value ->> 'done_when' from open_plan, json_each(${JSON.stringify(subtasks)}) where value ->> 'done_when' is not null;
    delete from delegation_item_needs where delegation in (select id from open_plan);
    insert into delegation_item_needs (delegation, position, needs)
      select open_plan.id, item.key, needed.value from open_plan, json_each(${JSON.stringify(subtasks)}) as item, json_each(item.value, '$.waits_for') as needed;
    insert into task_changes (task, author_kind, field, value) select task, 'user', 'plan', 'changed' from delegations where id in (select id from open_plan)
      and (exists (select * from plan_items except select * from earlier_items) or exists (select * from earlier_items except select * from plan_items));
    select id from open_plan;
    commit;`;
  announce();
  if (!saved) throw new Error("This plan is no longer open");
}

async function withSkill(subtask, inherited) {
  const bot = readBot(subtask.bot);
  const skills = await readSkills(bot);
  const skill = subtaskSkill(subtask.skill, inherited, skills);
  const problem = skillProblem(bot.agent, skill, skills);
  if (problem) throw new Error(problem);
  return { ...subtask, skill };
}

const readPlanAnswer = (delegation) => query`
  select reply from delegation_runs join task_runs on task_runs.id = run where delegation = ${String(delegation)} and task_runs.state = 'planned' order by run desc limit 1`;

export async function approvePlan(task, planned) {
  await loadProfiles();
  const problem = problemWithPlan(planned, task.bot, teamOf(task.bot));
  if (problem) throw new Error(problem);
  const [answered] = await readPlanAnswer(task.delegation);
  const subtasks = (await Promise.all(planned.map((subtask) => withSkill(subtask, task.skill)))).map((subtask) => ({ ...subtask, changed: changedTexts(subtask, answered?.reply ?? "") }));
  const [approved] = await query`
    begin immediate;
    create temp table approved_items as
      select delegations.id as delegation, key as place, (select seq from sqlite_sequence where name = 'tasks') + 1 + key as task,
        key + (select coalesce(max(position), -1) + 1 from subtasks where delegation = delegations.id) as position,
        1 + (select coalesce(max(coalesce(round, 1)), 0) from subtasks left join subtask_rounds using (task) where delegation = delegations.id) as round,
        value ->> 'bot' as bot, value ->> 'title' as title, value ->> 'details' as details, value ->> 'skill' as skill,
        coalesce(value ->> 'done_when', '') as done_when, value -> 'waits_for' as waits_for, value -> 'changed' as changed
      from delegations, json_each(${JSON.stringify(subtasks)})
      where delegations.id = ${String(task.delegation)} and delegations.state = 'plan'
        and exists (select 1 from delegation_runs join task_runs on task_runs.id = run where delegation = delegations.id and task_runs.state = 'planned');
    insert into tasks (id, title, details, bot, state) select task, title, details, bot, 'doing' from approved_items order by position;
    insert into task_skills (task, skill) select task, skill from approved_items;
    insert into task_conditions (task, done_when) select task, done_when from approved_items;
    insert into subtasks (task, delegation, position) select task, delegation, position from approved_items;
    insert into subtask_rounds (task, round) select task, round from approved_items;
    insert into task_needs (task, needs) select item.task, needed.task from approved_items as item, json_each(item.waits_for) as number
      join approved_items as needed on needed.place = number.value;
    insert into task_runs (task, bot, state, comment) select task, bot, 'waiting', '' from approved_items order by position;
    insert into task_changes (task, author_kind, field, value) select task, 'user', 'plan', 'approved' from delegations where id in (select delegation from approved_items);
    insert into task_changes (task, author_kind, author, field) select item.task, 'bot', lead.bot, 'created'
      from approved_items as item join delegations on delegations.id = item.delegation join tasks as lead on lead.id = delegations.task order by position;
    insert into task_changes (task, author_kind, field, value) select task, 'user', text.value, case text.value when 'title' then title when 'details' then details else done_when end
      from approved_items, json_each(changed) as text order by position, text.key;
    insert into task_changes (task, author_kind, field, value, run) select task, 'user', 'column', 'doing', id from task_runs where task in (select task from approved_items) order by id;
    update delegations set state = 'working' where id in (select delegation from approved_items) returning id;
    commit;`;
  announce();
  if (!approved) throw new Error("This plan is no longer open");
}

async function reopenDelegations() {
  const [reopened] = await query`
    begin immediate;
    create temp table reopened as select run, delegation from delegation_runs join task_runs on task_runs.id = run
      where purpose = 'final' and task_runs.state = 'waiting'
        and exists (select 1 from subtasks join tasks as part on part.id = subtasks.task where subtasks.delegation = delegation_runs.delegation and part.state <> 'done');
    update task_runs set state = 'planned' where id in (select run from reopened);
    update delegation_runs set purpose = 'plan' where run in (select run from reopened);
    update delegations set state = 'working' where id in (select delegation from reopened);
    insert into task_changes (task, author_kind, field, note) select task, 'app', 'hold', 'A task has to be done again first' from delegations where id in (select delegation from reopened);
    select run from reopened;
    commit;`;
  return Boolean(reopened);
}

export async function settleDelegations() {
  const reopened = await reopenDelegations();
  const settled = await query`
    begin immediate;
    delete from delegations where task not in (select id from tasks);
    delete from delegation_items where delegation not in (select id from delegations);
    delete from delegation_item_skills where delegation not in (select id from delegations);
    delete from delegation_item_conditions where delegation not in (select id from delegations);
    delete from delegation_item_needs where delegation not in (select id from delegations);
    delete from subtask_rounds where task not in (select id from tasks);
    delete from delegation_runs where run not in (select id from task_runs);
    delete from subtasks where task not in (select id from tasks) or delegation not in (select id from delegations);
    insert into task_runs (task, bot, state, comment)
      select tasks.id, tasks.bot, 'waiting', last.comment from delegations join tasks on tasks.id = delegations.task
        join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
      where delegations.state = 'working' and last.state = 'planned' and delegations.id in (select delegation from subtasks)
        and not exists (select 1 from subtasks join tasks as part on part.id = subtasks.task where delegation = delegations.id and part.state <> 'done');
    insert into task_changes (task, author_kind, field, previous, value, note, run)
      select task_runs.task, 'app', 'column', 'doing', 'doing', 'All tasks are done', task_runs.id from delegations join task_runs on task_runs.task = delegations.task
      where delegations.state = 'working' and task_runs.state = 'waiting';
    insert into delegation_runs (run, delegation, purpose)
      select task_runs.id, delegations.id, 'final' from delegations join task_runs on task_runs.task = delegations.task
      where delegations.state = 'working' and task_runs.state = 'waiting';
    update task_runs set state = 'delegated' where state = 'planned'
      and id in (select plan.run from delegation_runs as plan join delegation_runs as final on final.delegation = plan.delegation and final.purpose = 'final'
        join task_runs as last on last.id = final.run and last.state = 'waiting');
    insert into task_changes (task, author_kind, field, previous, value, note) select id, 'app', 'column', 'doing', 'todo', 'Its tasks were deleted' from tasks
      where state = 'doing' and id in (select task from delegations where state = 'working' and id not in (select delegation from subtasks));
    update tasks set state = 'todo' where state = 'doing' and id in (select task from delegations where state = 'working' and id not in (select delegation from subtasks));
    update task_runs set state = 'stopped' where state = 'planned'
      and task in (select task from delegations where state = 'working' and id not in (select delegation from subtasks));
    update delegations set state = 'ended' where state = 'working'
      and not exists (select 1 from task_runs where task = delegations.task and state = 'planned') returning id;
    commit;`;
  if (reopened || settled.length) announce();
}
