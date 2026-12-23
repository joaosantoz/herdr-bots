import { query } from "./database.js";

const mostRows = 500;

const batches = (rows) => Array.from({ length: Math.ceil(rows.length / mostRows) }, (_batch, index) => rows.slice(index * mostRows, (index + 1) * mostRows));

export async function saveResponses(agent, bot, source, responses) {
  for (const rows of batches(responses)) {
    await query`
      insert into usage_responses (agent, id, bot, source, model, time, input, written, cached, output)
      select ${agent}, value ->> 'id', ${bot}, ${source}, value ->> 'model', value ->> 'time', value ->> 'input', value ->> 'written', value ->> 'cached', value ->> 'output'
      from json_each(${JSON.stringify(rows)}) where true
      on conflict (agent, id) do update set bot = excluded.bot, source = excluded.source, model = excluded.model, time = excluded.time,
        input = excluded.input, written = excluded.written, cached = excluded.cached, output = excluded.output
      where (bot, source, model, time, input, written, cached, output)
        is not (excluded.bot, excluded.source, excluded.model, excluded.time, excluded.input, excluded.written, excluded.cached, excluded.output)`;
  }
}

export async function saveLimits(agent, bot, limits) {
  const last = limits.at(-1);
  if (!last) return;
  await query`
    insert into usage_limits (bot, agent, time, text) values (${bot}, ${agent}, ${last.time}, ${last.text})
    on conflict (bot, agent) do update set time = excluded.time, text = excluded.text where excluded.time > usage_limits.time`;
}

export async function readAllSources() {
  const rows = await query`select bot, path, position, first_time, last_time from usage_sources`;
  return rows.reduce((found, { bot, ...source }) => found.set(bot, (found.get(bot) ?? new Map()).set(source.path, source)), new Map());
}

export async function readSources(bot) {
  const rows = await query`select path, position, first_time, last_time from usage_sources where bot = ${bot}`;
  return new Map(rows.map((row) => [row.path, row]));
}

export async function saveSource(bot, { path, position, first_time, last_time }) {
  await query`
    insert into usage_sources (path, bot, position, first_time, last_time)
    values (${path}, ${bot}, ${String(position)}, nullif(${first_time ?? ""}, ''), nullif(${last_time ?? ""}, ''))
    on conflict (path, bot) do update set position = excluded.position, first_time = excluded.first_time, last_time = excluded.last_time
    where (position, first_time, last_time) is not (excluded.position, excluded.first_time, excluded.last_time)`;
}

export async function readTurnTotals(source) {
  const rows = await query`
    select model, sum(input) as input, sum(written) as written, sum(cached) as cached, sum(output) as output
    from usage_responses where agent = 'droid' and source = ${source} and id like 'turn %' group by model`;
  return Object.fromEntries(rows.map(({ model, ...tokens }) => [model, tokens]));
}

export const readTotals = (today, week) => query`
  with periods (period, start) as (values ('today', ${today}), ('week', ${week}), ('total', ''))
  select bot, period, agent, model, sum(coalesce(input, 0) + coalesce(written, 0)) as input, sum(coalesce(output, 0)) as output, sum(coalesce(cached, 0)) as cached,
    sum(input is not null) as saved, sum(input is null) as unsaved, sum(time is null) as undated
  from usage_responses join periods on coalesce(time, '') >= start
  where input is null or input + coalesce(written, 0) + coalesce(cached, 0) + coalesce(output, 0) > 0
  group by bot, period, agent, model
  order by input + output + cached desc, model`;

export async function readFirstTime() {
  const [first] = await query`select min(time) as time from usage_responses`;
  return first?.time ?? null;
}

export const readLimits = () => query`
  select bot, agent, time, text from usage_limits
  where not exists (select 1 from usage_responses as later where later.bot = usage_limits.bot and later.agent = usage_limits.agent and later.time > usage_limits.time)`;
