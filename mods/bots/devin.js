import { home } from "herdr";
import { exists } from "fs/promises";
import { compactionEvent } from "./conversations.js";
import { readFrom } from "./database.js";
import { splitQuote } from "./quotes.js";

export const devinFolder = () => `${home()}/.local/share/devin/cli`;
export const devinDatabase = () => `${devinFolder()}/sessions.db`;

const isoTime = (value) => new Date(value > 1e11 ? value : value * 1000).toISOString();

function toolText(content) {
  return (content ?? []).map((part) => part.content?.text ?? part.newText ?? "").filter(Boolean).join("\n");
}

function toolEvent(tool, session, time) {
  const call = { ...tool.call, ...Object.fromEntries(Object.entries(tool.update ?? {}).filter(([, value]) => value !== null)) };
  const input = call.rawInput ? JSON.stringify(call.rawInput, null, 2) : "";
  return {
    kind: "event",
    id: `devin-${session}-${tool.id}`,
    time,
    title: call.title ?? "Used a tool",
    changes: null,
    failed: call.status === "failed",
    detail: [input, toolText(call.content)].filter(Boolean).join("\n\n").slice(0, 3000),
  };
}

function messageItems(row) {
  const time = isoTime(row.time);
  const id = `devin-${row.session}-${row.id}`;
  const text = (row.text ?? "").trim();
  if (row.compacted) return [compactionEvent(id, time)];
  if (row.role === "user") return row.typed && text ? [{ kind: "mine", id, time, ...splitQuote(text), queued: row.queued === true }] : [];
  if (row.role !== "assistant") return [];
  const mark = row.calls > 0 ? { unfinished: true } : {};
  const events = JSON.parse(row.tools).map((tool) => ({ ...toolEvent(tool, row.session, time), ...mark }));
  return text ? [{ kind: "reply", id, time, text, ...mark }, ...events] : events;
}

async function readRows(folder, limit, session = "", node = "", start = "") {
  if (!(await exists(devinDatabase()))) return [];
  return readFrom(devinDatabase())`
    with recursive session as (
      select id, main_chain_id from sessions
      where working_directory = ${folder} and hidden = 0 and ${session} in ('', id)
      order by last_activity_at desc limit 1
    ),
    nodes as (select * from message_nodes where session_id = (select id from session)),
    chain(node_id, previous, depth) as (
      select node_id, coalesce(json_extract(metadata, '$.summarized_from'), parent_node_id), 0 from nodes
      where node_id = coalesce(cast(nullif(${start}, '') as integer), (select main_chain_id from session), (select max(node_id) from nodes))
      union all
      select nodes.node_id, coalesce(json_extract(nodes.metadata, '$.summarized_from'), nodes.parent_node_id), depth + 1 from chain
      join nodes on nodes.node_id = previous
      where depth < cast(${String(limit)} as integer) or ${node} <> ''
    ),
    shown as (
      select case ${node} when '' then 0 else (select max(0, depth - cast(${String(limit)} as integer) / 2) from chain where node_id = cast(${node} as integer)) end as first_depth
    )
    select nodes.session_id as session, nodes.node_id as id, nodes.created_at as time, previous,
      json_extract(chat_message, '$.role') as role,
      case json_type(chat_message, '$.content') when 'text' then json_extract(chat_message, '$.content') end as text,
      json_extract(chat_message, '$.metadata.is_user_input') as typed,
      json_extract(metadata, '$.summarized_from') is not null as compacted,
      (select json_group_array(json_object('id', tool_call_id, 'call', json(tool_call_json), 'update', json(tool_call_update_json)))
        from tool_call_state
        where session_id = nodes.session_id and instr(nodes.chat_message, tool_call_id) > 0) as tools
    from chain join nodes using (node_id) join shown
    where json_valid(chat_message) and depth between first_depth and first_depth + cast(${String(limit)} as integer)
    order by depth desc`;
}

export const readDevin = async (...choice) => (await readRows(...choice)).flatMap(messageItems);

export async function devinSessions(folder, most = -1) {
  if (!(await exists(devinDatabase()))) return [];
  const sessions = await readFrom(devinDatabase())`
    select id from sessions where working_directory = ${folder} and hidden = 0 order by last_activity_at desc limit cast(${String(most)} as integer)`;
  return sessions.map(({ id }) => id);
}

export async function hasDevinNode(folder, session, node) {
  if (!(await exists(devinDatabase()))) return false;
  const found = await readFrom(devinDatabase())`
    select 1 as found from message_nodes join sessions on sessions.id = session_id
    where session_id = ${session} and node_id = cast(${String(node)} as integer) and working_directory = ${folder} and hidden = 0`;
  return found.length > 0;
}

export async function readDevinPart(folder, session, place, limit) {
  const rows = await readRows(folder, limit, session, "", place === null ? "" : String(place.start));
  if (!rows.length) return { items: [], count: 0, start: place, next: null, oldest: "", newest: "" };
  const [first] = rows;
  return { items: rows.flatMap(messageItems), count: rows.length, start: { start: rows.at(-1).id, after: rows.at(-1).id }, next: first.previous === null ? null : { start: first.previous, after: first.id }, oldest: isoTime(first.time), newest: isoTime(rows.at(-1).time) };
}

export async function readDevinSessions(folder, limit, most) {
  const sessions = await devinSessions(folder, most);
  const conversations = [];
  let left = limit;
  for (const id of sessions) {
    if (left <= 0) break;
    const rows = await readRows(folder, left, id);
    left -= rows.length;
    conversations.unshift(rows.flatMap(messageItems));
  }
  return conversations;
}

function withQueued(rows) {
  let working = false;
  return rows.map((row) => {
    const queued = working;
    if (row.role === "assistant") working = row.calls > 0;
    if (row.role === "user" && row.typed) working = true;
    return { ...row, queued };
  });
}

export async function readDevinSince(folder, since) {
  if (!(await exists(devinDatabase()))) return [];
  const rows = await readFrom(devinDatabase())`
    with recursive session as (
      select id, coalesce(main_chain_id, (select max(node_id) from message_nodes where session_id = sessions.id)) as last_node from sessions
      where working_directory = ${folder} and hidden = 0
      order by last_activity_at desc limit 1
    ),
    chain(session_id, node_id, depth) as (
      select id, last_node, 0 from session
      union all
      select session_id, coalesce(json_extract(metadata, '$.summarized_from'), parent_node_id), depth + 1
      from chain join message_nodes using (session_id, node_id)
      where created_at / iif(created_at > 100000000000, 1000, 1) >= unixepoch(${since.toISOString()})
    ),
    messages as (
      select session_id as session, node_id as id, created_at as time, depth, chat_message, json_extract(metadata, '$.summarized_from') is not null as compacted,
        json_extract(chat_message, '$.role') as role,
        coalesce(json_array_length(chat_message, '$.tool_calls'), 0) as calls
      from chain join message_nodes using (session_id, node_id)
      where json_valid(chat_message)
    )
    select session, id, time, role, compacted, calls,
      case json_type(chat_message, '$.content') when 'text' then json_extract(chat_message, '$.content') end as text,
      json_extract(chat_message, '$.metadata.is_user_input') as typed,
      iif(calls > 0, json_array(json_object('id', 'tools-' || id)), '[]') as tools
    from messages where role in ('user', 'assistant') or compacted
    order by depth desc`;
  return withQueued(rows).flatMap(messageItems);
}

export async function findInDevin(folder, [first, second, third], hiddenPrompts, limit) {
  if (!(await exists(devinDatabase()))) return [];
  const rows = await readFrom(devinDatabase())`
    with recursive found_sessions as (
      select id, coalesce(main_chain_id, (select max(node_id) from message_nodes where session_id = sessions.id)) as last_node from sessions
      where working_directory = ${folder} and hidden = 0
    ),
    chain(session_id, node_id, previous) as (
      select session_id, node_id, coalesce(json_extract(message_nodes.metadata, '$.summarized_from'), parent_node_id) from found_sessions join message_nodes on session_id = id and node_id = last_node
      union
      select nodes.session_id, nodes.node_id, coalesce(json_extract(nodes.metadata, '$.summarized_from'), nodes.parent_node_id) from chain
      join message_nodes as nodes on nodes.session_id = chain.session_id and nodes.node_id = previous
    ),
    messages as materialized (
      select session_id, node_id, created_at as time, json_extract(chat_message, '$.role') as role,
        json_extract(chat_message, '$.metadata.is_user_input') as typed,
        case json_type(chat_message, '$.content') when 'text' then trim(json_extract(chat_message, '$.content'), char(9, 10, 13, 32)) end as text
      from chain join message_nodes using (session_id, node_id)
      where json_valid(chat_message) and json_extract(metadata, '$.summarized_from') is null
    ),
    turns as (
      select *, sum(role = 'user' and typed and text <> '') over (partition by session_id order by node_id) as turn from messages
      where role in ('user', 'assistant') and text <> ''
    ),
    opened as (
      select *, first_value(text) over (partition by session_id, turn order by node_id) as opening from turns
    )
    select * from (select session_id as session, node_id as id, time, role, typed, text, '[]' as tools,
      sum(role = 'assistant' or text not like '[reply to %') over (order by time desc, node_id desc) as place from opened
    where text regexp ${first} and text regexp ${second} and text regexp ${third}
      and (role = 'assistant' or typed) and not (turn > 0 and substr(opening, 1, 400) regexp ${hiddenPrompts}))
    where place <= cast(${String(limit)} as integer) order by time desc`;
  return rows.flatMap((row) => messageItems(row).map((item) => ({ ...item, source: { agent: "devin", session: row.session, entry: row.id } })));
}
