import { checking, exec } from "herdr";
import { valuesInSql } from "./card-fields.js";
import { botsRoot } from "./team.js";

const schema = `
  create table if not exists bots (name text primary key, agent text not null);
  create table if not exists default_bots (name text primary key);
  create table if not exists rooms (name text primary key, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists room_members (room text not null, bot text not null, primary key (room, bot));
  create table if not exists room_messages (id integer primary key, room text not null, sender text not null, text text not null,
    depth integer not null, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists room_deliveries (id integer primary key, room text not null, bot text not null, message_id integer not null,
    state text not null, sent_at text);
  create table if not exists room_quotes (message_id integer primary key, quoted_id integer not null);
  create index if not exists quoted_messages on room_quotes (quoted_id);
  create trigger if not exists room_quotes_end after delete on room_messages begin delete from room_quotes where message_id = old.id or quoted_id = old.id; end;
  create table if not exists bot_switches (id integer primary key, bot text not null, previous text not null, agent text not null,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists bot_profiles (bot text primary key, role text, description text, reports_to text, color text, body text, extra text);
  create table if not exists bot_categories (bot text primary key, category text not null);
  create table if not exists bot_names (name text primary key collate nocase, bot text not null, state text not null check (state in ('current', 'old', 'left')));
  create unique index if not exists current_bot_names on bot_names (bot) where state = 'current';
  create table if not exists former_bots (id integer primary key autoincrement, bot text not null, data text not null,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists bot_folders (bot text primary key, place text not null, birth text);
  create table if not exists bot_permissions (bot text not null, permission text not null, primary key (bot, permission));
  create table if not exists bot_orders (id integer primary key autoincrement, bot text not null, action text not null check (action in ('start', 'stop')), author text not null, reason text not null default '',
    state text not null default 'waiting', note text, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ended_at text);
  create table if not exists bot_extra_folders (bot text not null, path text not null, primary key (bot, path));
  create table if not exists bot_models (bot text not null, agent text not null, model text not null, effort text not null, label text not null, primary key (bot, agent));
  create table if not exists agent_models (agent text not null, position integer not null, model text not null, effort text not null, label text not null, primary key (agent, model, effort));
  create table if not exists model_changes (id integer primary key autoincrement, bot text not null, agent text not null,
    author_kind text not null check (author_kind in ('user', 'bot')), author text not null default '' check ((author_kind = 'bot') = (author <> '')), reason text not null,
    previous_model text, previous_effort text, previous_label text, model text not null, effort text not null, label text not null, state text not null, terminal text, problem text,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ended_at text);
  create unique index if not exists waiting_model_changes on model_changes (bot) where state = 'waiting';
  create view if not exists changing_bots as select bot from model_changes where state in ('waiting', 'restarting', 'starting');
  create table if not exists bot_conversations (id integer primary key autoincrement, bot text not null, agent text not null, run integer not null, state text not null, terminal text,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create view if not exists restarting_bots as select bot from changing_bots union all select bot from bot_conversations where state in ('restarting', 'starting');
  create table if not exists tasks (id integer primary key autoincrement, title text not null, details text not null, bot text not null, state text not null,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists card_counts (board text primary key, prefix text not null default '', last integer not null);
  create table if not exists card_numbers (task integer primary key, board text not null default '', number integer not null, unique (board, number));
  create trigger if not exists number_new_card after insert on tasks begin
    insert into card_counts (board, last) select '', new.id - 1 where not exists (select 1 from card_counts where board = '');
    update card_counts set last = last + 1 where board = '' and not exists (select 1 from card_numbers where task = new.id);
    insert into card_numbers (task, number) select new.id, last from card_counts where board = '' and not exists (select 1 from card_numbers where task = new.id); end;
  create trigger if not exists number_of_card_end after delete on tasks begin delete from card_numbers where task = old.id; end;
  create view if not exists card_keys as
    select tasks.id as task, coalesce(number, tasks.id) as number, nullif(prefix, '') as prefix, nullif(prefix, '') || '-' || coalesce(number, tasks.id) as key,
      coalesce(nullif(prefix, '') || '-', '') || coalesce(number, tasks.id) as label
    from tasks left join card_numbers on card_numbers.task = tasks.id left join card_counts on card_counts.board = coalesce(card_numbers.board, '');
  create table if not exists card_fields (task integer primary key, priority text not null default '', type text not null default '');
  create trigger if not exists card_fields_end after delete on tasks begin delete from card_fields where task = old.id; end;
  create table if not exists card_projects (task integer primary key, project text not null);
  create trigger if not exists card_projects_end after delete on tasks begin delete from card_projects where task = old.id; end;
  create view if not exists card_values as select column1 as field, column2 as value, column3 as label, column4 as position from (values ${valuesInSql});
  create table if not exists task_runs (id integer primary key autoincrement, task integer not null, bot text not null, state text not null,
    comment text not null, reply text, problem text, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), sent_at text, ended_at text);
  create view if not exists busy_bots as
    select bot from room_deliveries where state in ('sending', 'sent', 'stopping')
    union all select bot from task_runs where state in ('sending', 'sent', 'stopping');
  create view if not exists kept_answers as
    select id, task, bot, reply, ended_at from task_runs where state = 'answered' or (reply is not null and problem is not null);
  create table if not exists delegations (id integer primary key autoincrement, task integer not null, state text not null);
  create table if not exists delegation_items (delegation integer not null, position integer not null, bot text not null, title text not null, details text not null,
    primary key (delegation, position));
  create table if not exists delegation_runs (run integer primary key, delegation integer not null, purpose text not null);
  create table if not exists subtasks (task integer primary key, delegation integer not null, position integer not null);
  create table if not exists task_skills (task integer primary key, skill text not null);
  create table if not exists delegation_item_skills (delegation integer not null, position integer not null, skill text not null, primary key (delegation, position));
  create table if not exists task_conditions (task integer primary key, done_when text not null);
  create table if not exists delegation_item_conditions (delegation integer not null, position integer not null, done_when text not null, primary key (delegation, position));
  create table if not exists task_checks (task integer primary key, command text not null, folder text not null);
  create table if not exists run_reminders (run integer primary key, answer text not null, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists check_returns (run integer primary key, task integer not null);
  create table if not exists epics (task integer primary key);
  create table if not exists task_needs (task integer not null, needs integer not null, primary key (task, needs));
  create table if not exists delegation_item_needs (delegation integer not null, position integer not null, needs integer not null, primary key (delegation, position, needs));
  create table if not exists subtask_rounds (task integer primary key, round integer not null);
  create view if not exists held_tasks as
    select distinct task from task_needs join tasks as needed on needed.id = needs where needed.state <> 'done';
  create view if not exists task_results as
    select id as task, bot, title, (select reply from kept_answers where task = tasks.id order by id desc limit 1) as reply,
      (select state from task_runs where task = tasks.id order by id desc limit 1) <> 'answered' as marked_by_user from tasks;
  create table if not exists usage_responses (agent text not null, id text not null, bot text not null, source text not null, model text not null, time text,
    input integer, written integer, cached integer, output integer, primary key (agent, id));
  create index if not exists usage_responses_of_bot on usage_responses (bot, agent, time);
  create table if not exists usage_sources (path text not null, bot text not null, position text not null, first_time text, last_time text, primary key (path, bot));
  create table if not exists usage_limits (bot text not null, agent text not null, time text not null, text text not null, primary key (bot, agent));
  create table if not exists task_changes (id integer primary key autoincrement, task integer not null,
    author_kind text not null check (author_kind in ('user', 'bot', 'app')), author text not null default '' check ((author_kind = 'bot') = (author <> '')),
    field text not null, previous text, value text, note text, run integer, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create index if not exists task_changes_of_task on task_changes (task, id);
  create view if not exists card_writers as
    select tasks.id as task, texts.field, (select case author_kind when 'bot' then author end from task_changes
      where task_changes.task = tasks.id and task_changes.field in (texts.field, 'created') order by id desc limit 1) as bot
    from tasks, (select 'title' as field union all select 'details' union all select 'done_when') as texts;
  create table if not exists task_places (task integer not null, place text not null, position integer not null, chosen_by_user integer not null, primary key (task, place));
  create view if not exists waiting_cards as
    select tasks.id as task, coalesce(last.ended_at, tasks.created_at) as time,
      case when tasks.state in ('backlog', 'todo') then tasks.state when last.state = 'waiting' and tasks.id in (select task from held_tasks) then 'todo' end as place
    from tasks left join task_runs as last on last.id = (select max(id) from task_runs where task = tasks.id)
    where tasks.id not in (select task from epics) and tasks.id not in (select task from delegations);
  create view if not exists card_lines as
    select cards.task, cards.place, is_here, coalesce(chosen_by_user, 0) as chosen_by_user,
      row_number() over (partition by cards.place order by position is null, position,
        case when cards.place in (select place from task_places) then (select max(id) from task_changes where task_changes.task = cards.task and field in ('created', 'column') and coalesce(value, '') <> 'doing') end, time desc, cards.task desc) as line
    from (select task, place, time, 1 as is_here from waiting_cards where place is not null
        union all select task, place, null, 0 from task_places where not exists (select 1 from waiting_cards where waiting_cards.task = task_places.task and waiting_cards.place = task_places.place)) as cards
      left join task_places on task_places.task = cards.task and task_places.place = cards.place;
  create view if not exists card_places as
    select task, place, chosen_by_user, line, row_number() over (partition by place order by line) as position from card_lines where is_here;
  create table if not exists bot_starts (run integer primary key, bot text not null, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create view if not exists bot_cards as
    select start.task, start.author as bot, latest.id as change, latest.value as place, latest.run
    from task_changes as start join task_changes as latest on latest.id = (select max(id) from task_changes where task = start.task and field = 'column')
    where start.field = 'column' and start.value = 'doing' and start.author_kind = 'bot'
      and not exists (select 1 from task_changes as later where later.task = start.task and later.field = 'column' and later.id > start.id
        and (later.value in ('backlog', 'todo') or (later.value = 'doing' and later.author_kind = 'bot') or (later.value = 'done' and later.id < latest.id)));
  create table if not exists start_notices (change integer not null, reason text not null, bot text not null, state text not null, primary key (change, reason));
  create view if not exists card_news as
    select bot_cards.bot, bot_cards.task, change, bot_cards.run, coalesce(task_runs.bot, tasks.bot) as worker, case place when 'doing' then 'blocked' else place end as reason
    from bot_cards join tasks on tasks.id = bot_cards.task left join task_runs on task_runs.id = bot_cards.run
    where coalesce(task_runs.bot, tasks.bot) <> bot_cards.bot;
  create table if not exists delivery_pauses (id integer primary key check (id = 1), created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists team_moves (id integer primary key check (id = 1), created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists bot_messages (id integer primary key autoincrement, sender text not null, receiver text not null, text text not null,
    state text not null default 'waiting', wait text, looked_at text, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), sent_at text);
  create index if not exists bot_messages_by_state on bot_messages (state, receiver, id);
  create table if not exists room_turns (delivery integer primary key, turn integer not null, first_message integer not null, place integer not null, read_to integer);
  create index if not exists room_turns_of_message on room_turns (turn);
  create table if not exists room_calls (message integer not null, delivery integer not null, primary key (message, delivery)) without rowid;
  create index if not exists room_calls_of_delivery on room_calls (delivery);
  create trigger if not exists room_turns_end after delete on room_deliveries begin delete from room_turns where delivery = old.id; delete from room_calls where delivery = old.id;
    delete from room_shown where delivery = old.id; delete from room_later where delivery = old.id; end;
  create table if not exists room_shown (message integer not null, delivery integer not null, was_waiting integer not null, primary key (message, delivery)) without rowid;
  create index if not exists room_shown_of_delivery on room_shown (delivery);
  create table if not exists room_later (delivery integer not null, message integer not null, primary key (delivery, message)) without rowid;
  create trigger if not exists room_later_goes after update of state on room_deliveries
    when new.state in ('answered', 'passed') and exists (select 1 from room_later where delivery = new.id) and exists (select 1 from room_members where room = new.room and bot = new.bot) begin
    insert into room_deliveries (room, bot, message_id, state) select new.room, new.bot, max(message), 'waiting' from room_later where delivery = new.id;
    insert into room_turns (delivery, turn, first_message, place)
      select (select max(id) from room_deliveries), turn, (select min(message) from room_later where delivery = new.id), place from room_turns where delivery = new.id;
    insert or ignore into room_calls (message, delivery) select message, (select max(id) from room_deliveries) from room_later where delivery = new.id;
    delete from room_calls where delivery = new.id and message in (select message from room_later where delivery = new.id);
    delete from room_later where delivery = new.id; end;
  create view if not exists room_line as
    select room_deliveries.*, coalesce(turn, message_id) as turn, coalesce(first_message, message_id) as first_message, coalesce(place, 0) as place, coalesce(read_to, message_id) as read_to,
      (select min(depth) from room_messages where room_messages.id in (select message_id union select first_message union select message from room_calls where delivery = room_deliveries.id)) as depth,
      (select created_at from room_messages where room_messages.id = coalesce(first_message, message_id)) as created_at
    from room_deliveries left join room_turns on delivery = room_deliveries.id;
  create view if not exists work_in_line as
    select bot, created_at from room_line where state = 'waiting'
    union all select bot, created_at from task_runs where state = 'waiting' and task not in (select task from held_tasks);
  create view if not exists messages_in_line as
    select receiver as bot, created_at from bot_messages where state = 'waiting' and coalesce(looked_at, created_at) >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 seconds');
  create table if not exists calls (id integer primary key autoincrement, bot text not null, place text not null check (place in ('chat', 'room', 'card')), target text not null,
    message text not null, text text not null, created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ended_at text);
  create unique index if not exists called_messages on calls (bot, place, message);
  create unique index if not exists open_calls on calls (bot, place, target) where ended_at is null;
  create trigger if not exists calls_answered_in_room after insert on room_messages when new.sender = '' begin
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'room' and target = new.room and ended_at is null; end;
  create trigger if not exists calls_answered_in_card after insert on task_changes when new.author_kind = 'user' begin
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'card' and target = cast(new.task as text) and ended_at is null; end;
  create trigger if not exists calls_follow_room after update of name on rooms begin update calls set target = new.name where place = 'room' and target = old.name; end;
  create trigger if not exists calls_end_with_room after delete on rooms begin delete from calls where place = 'room' and target = old.name; end;
  create trigger if not exists calls_end_with_card after delete on tasks begin delete from calls where place = 'card' and target = cast(old.id as text); end;
  create view if not exists occupied_bots as
    select bot from busy_bots union all select receiver from bot_messages where state = 'sending';
  create table if not exists read_instructions (bot text primary key, reader text not null, text text not null, previous text, delivery text);
  create table if not exists removed_notes (note integer primary key, bot text not null);
  create table if not exists edited_notes (note integer primary key, bot text not null, before text not null);
  create table if not exists corrected_notes (fingerprint text primary key, time text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
  create table if not exists team_notes (id integer primary key autoincrement, text text not null, fingerprint text not null, first_fingerprint text not null,
    author text not null, source text not null, place text not null, edited integer not null default 0,
    created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), changed_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), removed_at text);`;

function quoted(value) {
  const hexadecimal = encodeURIComponent(value).replace(/%([0-9A-F]{2})|(.)/g, (_match, code, letter) => code ?? letter.charCodeAt(0).toString(16).padStart(2, "0"));
  return `cast(x'${hexadecimal}' as text)`;
}

const textOf = (parts, values) => String.raw({ raw: parts }, ...values.map(quoted));

async function runStatements(options, path, statements) {
  const result = await exec("sqlite3", ["-json", ...options, path, ...statements]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout;
}

async function runStatement(options, path, parts, values) {
  const statements = textOf(parts, values).split(/;\s*(?:\n|$)/).filter((statement) => statement.trim());
  return JSON.parse((await runStatements(options, path, statements)) || "[]");
}

const ownOptions = ["-cmd", ".timeout 2000", "-cmd", schema];
const ownPath = () => (checking() ? ":memory:" : `${botsRoot()}/bots.db`);

export const query = (parts, ...values) => runStatement(ownOptions, ownPath(), parts, values);

async function answerTogether(requests) {
  try {
    const output = await runStatements(ownOptions, ownPath(), requests.flatMap(({ statement }) => [statement, "select 'end' as answer"]));
    const answers = output.split('[{"answer":"end"}]\n');
    requests.forEach(({ resolve }, index) => resolve(JSON.parse(answers[index] || "[]")));
  } catch (error) {
    requests.forEach(({ reject }) => reject(error));
  }
}

export function queryTogether() {
  let requests = [];
  const send = async () => {
    await null;
    const ready = requests;
    requests = [];
    await answerTogether(ready);
  };
  return (parts, ...values) =>
    new Promise((resolve, reject) => {
      requests.push({ statement: textOf(parts, values), resolve, reject });
      if (requests.length === 1) send();
    });
}

export const readFrom = (path) => (parts, ...values) => runStatement(["-readonly", "-cmd", ".timeout 2000"], path, parts, values);
