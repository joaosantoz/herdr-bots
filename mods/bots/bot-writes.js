import { birthOf, since } from "./birth.js";
import { queryTogether } from "./database.js";
import { botsRoot } from "./team.js";

const sources = [
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from room_messages where id = ${seen}) as at from room_messages`,
    rows: (query, seen, top, kept) => query`
      select id, sender as bot, room as place, text, created_at as time, 1 as counts, 0 as is_open from room_messages
      where (id > ${seen} and id <= ${top} and id in (select max(id) from room_messages where id > ${seen} and id <= ${top} and sender <> '' group by sender))
        or id in (select value from json_each(${kept}))`,
    place: (place) => ({ room: place }),
  },
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from task_runs where id = ${seen}) as at from task_runs`,
    rows: (query, seen, top, kept) => query`
      select task_runs.id, task_runs.bot, title as place, reply as text, coalesce(ended_at, task_runs.created_at) as time,
        coalesce(reply, '') <> '' as counts, task_runs.state not in ('answered', 'failed', 'stopped', 'delegated') as is_open
      from task_runs join tasks on tasks.id = task
      where (task_runs.id > ${seen} and task_runs.id <= ${top}
          and (task_runs.state not in ('answered', 'failed', 'stopped', 'delegated')
            or task_runs.id in (select id from (select id, max(coalesce(ended_at, created_at)) from task_runs
              where id > ${seen} and id <= ${top} and coalesce(reply, '') <> '' and state in ('answered', 'failed', 'stopped', 'delegated') group by bot))))
        or task_runs.id in (select value from json_each(${kept}))`,
    place: (place) => ({ task: place }),
  },
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from bot_messages where id = ${seen}) as at from bot_messages`,
    rows: (query, seen, top, kept) => query`
      select id, sender as bot, receiver as place, text, created_at as time, state <> 'cancelled' as counts, state = 'waiting' as is_open from bot_messages
      where (id > ${seen} and id <= ${top} and sender <> ''
          and (state = 'waiting' or id in (select max(id) from bot_messages where id > ${seen} and id <= ${top} and state not in ('cancelled', 'waiting') group by sender)))
        or id in (select value from json_each(${kept}))`,
    place: (place) => ({ to: place }),
  },
];

const nothingRead = () => ({ seen: 0, at: null, rows: [] });

const newest = (rows) => rows.reduce((found, row) => (found && Date.parse(found.time) >= Date.parse(row.time) ? found : row), undefined);

const newestOfEach = (rows) => [...Map.groupBy(rows, (row) => row.bot).values()].map(newest);

async function readSource(query, source, before) {
  const [marker] = await source.top(query, String(before.seen));
  const known = marker.top < before.seen || marker.at !== before.at ? nothingRead() : before;
  const kept = known.rows.map(({ id }) => id);
  const rows = await source.rows(query, String(known.seen), String(marker.top), JSON.stringify(kept));
  const returned = new Set(rows.map(({ id }) => id));
  if (kept.some((id) => !returned.has(id))) return readSource(query, source, nothingRead());
  const [{ at }] = marker.top === known.seen ? [{ at: known.at }] : await source.top(query, String(marker.top));
  const found = rows.map(({ id, bot, place, text, time, counts, is_open: isOpen }) => ({ id, bot, time, text, counts: Boolean(counts), isOpen: Boolean(isOpen), ...source.place(place) }));
  const settled = newestOfEach(found.filter((row) => row.counts && !row.isOpen));
  return { seen: marker.top, at, rows: [...settled, ...found.filter((row) => row.isOpen)] };
}

export class BotWrites {
  sources = sources.map(nothingRead);
  shown = {};
  reading = Promise.resolve();

  read(names) {
    this.reading = this.reading.then(() => this.readNow(names)).catch(() => this.shown);
    return this.reading;
  }

  async readNow(names) {
    const query = queryTogether();
    this.sources = await Promise.all(sources.map((source, index) => readSource(query, source, this.sources[index])));
    const rows = this.sources.flatMap((source) => source.rows.filter((row) => row.counts));
    const found = await Promise.all(names.map(async (name) => {
      const own = rows.filter((row) => row.bot === name);
      if (!own.length) return [];
      const write = newest(own.filter(since(await birthOf(`${botsRoot()}/${name}`))));
      return write ? [[name, write]] : [];
    }));
    this.shown = Object.fromEntries(found.flat());
    return this.shown;
  }
}
