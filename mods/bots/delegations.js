import { query } from "./database.js";
import { reportsOf } from "./hierarchy.js";
import { currentManagers } from "./manager.js";
import { planInstructions, problemWithPlan, readPlan, resultInstructions } from "./plan.js";
import { loadProfiles, readProfile } from "./profiles.js";
import { readSkills, skillProblem, subtaskSkill } from "./skills.js";
import { announce, failRun } from "./tasks.js";
import { readBot } from "./team.js";

const longestResult = 6000;

export const directReports = (manager) => reportsOf(currentManagers(), manager);

export async function delegateTask(id) {
  const [delegated] = await query`
    begin immediate;
    insert into task_runs (task, bot, state, comment)
      select id, bot, 'waiting', coalesce((select last.comment from task_runs as last where last.id = (select max(id) from task_runs where task = tasks.id) and last.state <> 'answered'), '')
      from tasks where id = ${String(id)} and state = 'todo' and id not in (select task from subtasks)
        and not exists (select 1 from task_runs where task = tasks.id and state in ('waiting', 'sending', 'sent', 'stopping', 'planned'))
      returning id;
    insert into delegations (task, state)
      select id, 'plan' from tasks where id = ${String(id)} and state = 'todo' and exists (select 1 from task_runs where task = tasks.id and state = 'waiting');
    insert into delegation_runs (run, delegation, purpose)
      select task_runs.id, (select max(id) from delegations where task = tasks.id), 'plan' from task_runs join tasks on tasks.id = task
      where tasks.id = ${String(id)} and tasks.state = 'todo' and task_runs.state = 'waiting';
    update tasks set state = 'doing' where id = ${String(id)} and state = 'todo' and exists (select 1 from task_runs where task = tasks.id and state = 'waiting');
    commit;`;
  announce();
  if (!delegated) throw new Error("This task can't be delegated now");
}

export async function instructionsFor(run) {
  if (run.purpose === "plan") {
    await loadProfiles();
    const reports = directReports(run.bot).map((name) => ({ ...readProfile(name), name }));
    return reports.length ? planInstructions(run.bot, reports) : null;
  }
  const results = await query`
    select tasks.bot, title, (select reply from kept_answers where task = tasks.id order by id desc limit 1) as reply,
      (select state from task_runs where task = tasks.id order by id desc limit 1) <> 'answered' as marked_by_user
    from subtasks join tasks on tasks.id = subtasks.task where delegation = ${String(run.delegation)} order by position`;
  return resultInstructions(run.bot, results, longestResult);
}

export async function receivePlan(run, answer) {
  await loadProfiles();
  const { subtasks, problem } = readPlan(answer, run.bot, directReports(run.bot));
  if (problem) {
    await failRun(run.id, problem);
    return;
  }
  await query`
    begin immediate;
    insert or replace into delegation_items (delegation, position, bot, title, details)
      select ${String(run.delegation)}, key, value ->> 'bot', value ->> 'title', value ->> 'details' from json_each(${JSON.stringify(subtasks)})
      where exists (select 1 from task_runs where id = ${String(run.id)} and state in ('sending', 'sent'));
    insert or replace into delegation_item_conditions (delegation, position, done_when)
      select ${String(run.delegation)}, key, value ->> 'done_when' from json_each(${JSON.stringify(subtasks)})
      where exists (select 1 from task_runs where id = ${String(run.id)} and state in ('sending', 'sent'));
    update task_runs set state = 'planned', reply = ${answer}, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where id = ${String(run.id)} and state in ('sending', 'sent');
    commit;`;
  announce();
}

export async function savePlan(task, subtasks) {
  const [saved] = await query`
    begin immediate;
    create temp table open_plan as select id from delegations where id = ${String(task.delegation)} and state = 'plan'
      and exists (select 1 from delegation_runs join task_runs on task_runs.id = run where delegation = delegations.id and task_runs.state = 'planned');
    delete from delegation_items where delegation in (select id from open_plan);
    insert into delegation_items (delegation, position, bot, title, details)
      select open_plan.id, key, value ->> 'bot', value ->> 'title', value ->> 'details' from open_plan, json_each(${JSON.stringify(subtasks)});
    delete from delegation_item_skills where delegation in (select id from open_plan);
    insert into delegation_item_skills (delegation, position, skill)
      select open_plan.id, key, value ->> 'skill' from open_plan, json_each(${JSON.stringify(subtasks)}) where value ->> 'skill' is not null;
    delete from delegation_item_conditions where delegation in (select id from open_plan);
    insert into delegation_item_conditions (delegation, position, done_when)
      select open_plan.id, key, value ->> 'done_when' from open_plan, json_each(${JSON.stringify(subtasks)}) where value ->> 'done_when' is not null;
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

export async function approvePlan(task, planned) {
  await loadProfiles();
  const problem = problemWithPlan(planned, task.bot, directReports(task.bot));
  if (problem) throw new Error(problem);
  const subtasks = await Promise.all(planned.map((subtask) => withSkill(subtask, task.skill)));
  const [approved] = await query`
    begin immediate;
    create temp table approved_items as
      select delegations.id as delegation, key as position, (select seq from sqlite_sequence where name = 'tasks') + 1 + key as task,
        value ->> 'bot' as bot, value ->> 'title' as title, value ->> 'details' as details, value ->> 'skill' as skill,
        coalesce(value ->> 'done_when', '') as done_when
      from delegations, json_each(${JSON.stringify(subtasks)})
      where delegations.id = ${String(task.delegation)} and delegations.state = 'plan'
        and exists (select 1 from delegation_runs join task_runs on task_runs.id = run where delegation = delegations.id and task_runs.state = 'planned');
    insert into tasks (id, title, details, bot, state) select task, title, details, bot, 'doing' from approved_items order by position;
    insert into task_skills (task, skill) select task, skill from approved_items;
    insert into task_conditions (task, done_when) select task, done_when from approved_items;
    insert into subtasks (task, delegation, position) select task, delegation, position from approved_items;
    insert into task_runs (task, bot, state, comment) select task, bot, 'waiting', '' from approved_items order by position;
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
    delete from delegation_runs where run not in (select id from task_runs);
    delete from subtasks where task not in (select id from tasks) or delegation not in (select id from delegations);
    insert into task_runs (task, bot, state, comment)
      select tasks.id, tasks.bot, 'waiting', last.comment from delegations join tasks on tasks.id = delegations.task
        join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
      where delegations.state = 'working' and last.state = 'planned' and delegations.id in (select delegation from subtasks)
        and not exists (select 1 from subtasks join tasks as part on part.id = subtasks.task where delegation = delegations.id and part.state <> 'done');
    insert into delegation_runs (run, delegation, purpose)
      select task_runs.id, delegations.id, 'final' from delegations join task_runs on task_runs.task = delegations.task
      where delegations.state = 'working' and task_runs.state = 'waiting';
    update task_runs set state = 'delegated' where state = 'planned'
      and id in (select plan.run from delegation_runs as plan join delegation_runs as final on final.delegation = plan.delegation and final.purpose = 'final'
        join task_runs as last on last.id = final.run and last.state = 'waiting');
    update tasks set state = 'todo' where state = 'doing' and id in (select task from delegations where state = 'working' and id not in (select delegation from subtasks));
    update task_runs set state = 'stopped' where state = 'planned'
      and task in (select task from delegations where state = 'working' and id not in (select delegation from subtasks));
    update delegations set state = 'ended' where state = 'working'
      and not exists (select 1 from task_runs where task = delegations.task and state = 'planned') returning id;
    commit;`;
  if (reopened || settled.length) announce();
}
