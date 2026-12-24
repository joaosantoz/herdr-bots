import { withKey } from "./card-keys.js";
import { query } from "./database.js";
import { matcher, sqlPatterns } from "./matching.js";
import { findSaved } from "./saved.js";
import { botsRoot } from "./team.js";

const mostShown = 20;

function findInRooms([first, second, third]) {
  return query`
    select id, room, text, time from (
      select id, room, text, created_at as time, row_number() over (partition by room order by id desc) as place from room_messages
      where text regexp ${first} and text regexp ${second} and text regexp ${third}
    ) where place <= ${String(mostShown)} + 0 order by id desc`;
}

function findInTasks([first, second, third], words) {
  return query`
    with answers as (
      select tasks.id, key, title, reply, ended_at as time from tasks join card_keys on card_keys.task = tasks.id
      join kept_answers on kept_answers.id = (select max(id) from kept_answers where task = tasks.id)
      where tasks.state = 'done' and reply <> ''
    ),
    parts as (
      select id, key, title, reply as text, time, 'answer' as part from answers
      union all
      select id, key, title, coalesce(key || ' ', '') || title || char(10) || details, created_at, 'request' from tasks join card_keys on card_keys.task = tasks.id
    )
    select *, coalesce(lower(key) in (select value from json_each(${JSON.stringify(words)})), 0) as is_named from parts
      where text regexp ${first} and text regexp ${second} and text regexp ${third} order by is_named desc, time desc limit 100`;
}

const isInRequest = (hit, matches) => hit.part === "request" && !matches(withKey(hit, hit.title));

const isNamed = (group) => Number(group.hits.some((hit) => hit.is_named));

const byTime = (first, second) => Date.parse(second.time) - Date.parse(first.time);

function groupsOf(kind, hits, keyOf, nameOf) {
  return [...Map.groupBy(hits, keyOf)].map(([key, found]) => ({ id: `${kind}-${key}`, kind, key, name: nameOf(found[0]), hits: found.sort(byTime).slice(0, mostShown) }));
}

export async function searchMessages(words, names) {
  const { matches, excerpt } = matcher(words);
  const patterns = sqlPatterns(words);
  const [saved, inRooms, inTasks] = await Promise.all([
    Promise.all(names.map(async (bot) => (await findSaved(`${botsRoot()}/${bot}`, words)).map((item) => ({ ...item, bot })))),
    findInRooms(patterns),
    findInTasks(patterns, words),
  ]);
  const withExcerpt = (hits) => hits.filter((hit) => matches(hit.text)).map(({ text, ...hit }) => ({ ...hit, excerpt: excerpt(text) }));
  return [
    ...groupsOf("bot", withExcerpt(saved.flat()), (hit) => hit.bot, (hit) => hit.bot),
    ...groupsOf("room", withExcerpt(inRooms), (hit) => hit.room, (hit) => hit.room),
    ...groupsOf("task", withExcerpt(inTasks.map((hit) => ({ ...hit, inRequest: isInRequest(hit, matches) }))), (hit) => hit.id, (hit) => withKey(hit, hit.title)),
  ].sort((first, second) => isNamed(second) - isNamed(first) || byTime(first.hits[0], second.hits[0]));
}
