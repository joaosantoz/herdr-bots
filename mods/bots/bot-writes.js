import { birthOf, since } from "./birth.js";
import { queryTogether } from "./database.js";
import { botsRoot } from "./team.js";

const sources = [
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from room_messages where id = ${seen}) as at from room_messages`,
    rows: (query, seen, top, open) => query`
      select id, sender as bot, room as place, text, created_at as time, 1 as counts, 0 as is_open from room_messages
      where (id > ${seen} and id <= ${top} and id in (select max(id) from room_messages where id > ${seen} and id <= ${top} and sender <> '' group by sender))
        or id in (select value from json_each(${open}))`,
    place: (place) => ({ room: place }),
  },
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from task_runs where id = ${seen}) as at from task_runs`,
    rows: (query, seen, top, open) => query`
      select task_runs.id, task_runs.bot, title as place, reply as text, coalesce(ended_at, task_runs.created_at) as time,
        reply is not null as counts, task_runs.state not in ('answered', 'failed', 'stopped') as is_open
      from task_runs join tasks on tasks.id = task
      where (task_runs.id > ${seen} and task_runs.id <= ${top}
          and (task_runs.state not in ('answered', 'failed', 'stopped')
            or task_runs.id in (select max(id) from task_runs where id > ${seen} and id <= ${top} and reply is not null group by bot)))
        or task_runs.id in (select value from json_each(${open}))`,
    place: (place) => ({ task: place }),
  },
  {
    top: (query, seen) => query`select coalesce(max(id), 0) as top, (select created_at from bot_messages where id = ${seen}) as at from bot_messages`,
    rows: (query, seen, top, open) => query`
      select id, sender as bot, receiver as place, text, created_at as time, state <> 'cancelled' as counts, state = 'waiting' as is_open from bot_messages
      where (id > ${seen} and id <= ${top} and sender <> ''
          and (state = 'waiting' or id in (select max(id) from bot_messages where id > ${seen} and id <= ${top} and state <> 'cancelled' group by sender)))
        or id in (select value from json_each(${open}))`,
    place: (place) => ({ to: place }),
  },
];

const nothingRead = () => ({ seen: 0, at: null, settled: new Map(), open: new Map() });

const newest = (rows) => rows.reduce((found, row) => (found && Date.parse(found.time) >= Date.parse(row.time) ? found : row), undefined);

async function readSource(source, before) {
  const query = queryTogether();
  const [marker] = await source.top(query, String(before.seen));
  const isReplaced = marker.top < before.seen || marker.at !== before.at;
  const known = isReplaced ? nothingRead() : before;
  const rows = await source.rows(query, String(known.seen), String(marker.top), JSON.stringify([...known.open.keys()]));
  const [{ at }] = marker.top === known.seen ? [{ at: known.at }] : await source.top(query, String(marker.top));
  const found = rows.map(({ id, bot, place, text, time, counts, is_open: isOpen }) => ({ id, bot, time, text, counts: Boolean(counts), isOpen: Boolean(isOpen), ...source.place(place) }));
  const settled = new Map(known.settled);
  found.filter((row) => row.counts && !row.isOpen).forEach((row) => settled.set(row.bot, newest([row, settled.get(row.bot)].filter(Boolean))));
  return { seen: marker.top, at, settled, open: new Map(found.filter((row) => row.isOpen).map((row) => [row.id, row])) };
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
    this.sources = await Promise.all(sources.map((source, index) => readSource(source, this.sources[index])));
    const rows = this.sources.flatMap(({ settled, open }) => [...settled.values(), ...[...open.values()].filter((row) => row.counts)]);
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
