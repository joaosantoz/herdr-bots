import { setShared, shared } from "herdr";
import { callIn } from "./calls.js";
import { query } from "./database.js";
import { quoteOf } from "./quotes.js";
import { movedKey } from "./conversations.js";
import { calledInReply } from "./markdown-names.js";
import { calledNames, everyone } from "./mentions.js";
import { namesOf } from "./names.js";
import { selectBot, selectRoom, selectedRoom } from "./team.js";

const previousStates = {
  waiting: ["failed", "interrupted"],
  sent: ["sending"],
  failed: ["sending", "sent"],
  interrupted: ["sending", "sent"],
  passed: ["sending", "sent"],
  stopped: ["stopping"],
};

export const roomsVersion = () => shared("bots.roomsVersion") ?? 0;

export const roomMembers = (room) => shared("bots.rooms")?.[room] ?? [];

export const roomsOf = (bot) => Object.entries(shared("bots.rooms") ?? {}).filter(([, members]) => members.includes(bot)).map(([room]) => room).sort();

export const announce = () => setShared("bots.roomsVersion", roomsVersion() + 1);

export const markerFor = (room, delivery) => `[room ${room} #${delivery}]`;

export const markedDelivery = (text) => Number(text.match(/^\[room \S+ #(\d+)\]/)?.[1] ?? 0);

export const roomChange = () => shared("bots.roomChange") ?? { version: 0, from: null, to: null };

function announceChange(from, to, members) {
  const { [from]: _previous, ...others } = shared("bots.rooms") ?? {};
  const marks = movedKey(shared("bots.read") ?? {}, shared("bots.pinned") ?? [], `#${from}`, to && `#${to}`);
  setShared("bots.read", marks.read);
  setShared("bots.pinned", marks.pinned);
  setShared("bots.roomChange", { version: roomChange().version + 1, from, to });
  setShared("bots.rooms", to ? { ...others, [to]: members } : others);
  announce();
}

export async function readRooms(read = query) {
  const version = roomsVersion();
  const rows = await read`
    select name, (select json_group_array(bot) from room_members where room = name) as members,
      sender, text, coalesce(room_messages.created_at, rooms.created_at) as time
    from rooms left join room_messages on id = (select max(id) from room_messages where room = name)`;
  if (version !== roomsVersion()) return readRooms();
  const rooms = rows.map((row) => ({ name: row.name, members: JSON.parse(row.members), last: { sender: row.sender, text: row.text, time: row.time } }));
  const members = Object.fromEntries(rooms.map((room) => [room.name, room.members]));
  if (JSON.stringify(members) !== JSON.stringify(shared("bots.rooms"))) setShared("bots.rooms", members);
  return rooms;
}

export async function createRoom(name, bots) {
  const [existing] = await query`select name from rooms where name = ${name}`;
  if (existing) throw new Error(`There is already a room named ${name}`);
  await query`
    begin immediate;
    insert into rooms (name) values (${name});
    insert into room_members (room, bot) select ${name}, value from json_each(${JSON.stringify(bots)});
    commit;`;
  announce();
}

export async function changeRoom(name, newName, bots) {
  const wasSelected = selectedRoom() === name;
  const found = (await query`select name from rooms where name in (${name}, ${newName})`).map((room) => room.name);
  if (!found.includes(name)) throw new Error("This room no longer exists");
  if (name !== newName && found.includes(newName)) throw new Error(`There is already a room named ${newName}`);
  const members = JSON.stringify(bots);
  await query`
    begin immediate;
    update rooms set name = ${newName} where name = ${name};
    update room_members set room = ${newName} where room = ${name};
    update room_messages set room = ${newName} where room = ${name};
    update room_deliveries set room = ${newName} where room = ${name};
    delete from room_members where room = ${newName} and bot not in (select value from json_each(${members}));
    insert or ignore into room_members (room, bot) select name, value from rooms, json_each(${members}) where name = ${newName};
    update room_deliveries set state = 'removed'
      where room = ${newName} and state in ('waiting', 'sending', 'sent', 'failed', 'interrupted') and bot not in (select value from json_each(${members}));
    commit;`;
  announceChange(name, newName, bots);
  if (wasSelected) selectRoom(newName);
}

export async function deleteRoom(name, nextBot) {
  await query`
    begin immediate;
    delete from room_deliveries where room = ${name};
    delete from room_messages where room = ${name};
    delete from room_members where room = ${name};
    delete from rooms where name = ${name};
    commit;`;
  announceChange(name, null, []);
  if (selectedRoom() === name) selectBot(nextBot);
}

export async function stopRoom(name) {
  await query`
    update room_deliveries set state = case state when 'waiting' then 'stopped' else 'stopping' end
    where room = ${name} and state in ('waiting', 'sending', 'sent')`;
  announce();
}

export function mentionedBots(text, members, { canCallAll = true, isReply = false } = {}) {
  const names = isReply ? calledInReply(text) : calledNames(text);
  if (canCallAll && names.some((name) => everyone.includes(name) && !members.includes(name))) return members;
  return members.filter((member) => namesOf(member).some((name) => names.includes(name.toLowerCase())));
}

export function recipientsOf(text, members, messages, quote = null) {
  const mentioned = mentionedBots(text, members);
  if (mentioned.length) return mentioned;
  if (members.includes(quote?.author)) return [quote.author];
  const last = messages.findLast((message) => members.includes(message.sender));
  return [last?.sender ?? members[0]];
}

export async function postMessage(room, sender, text, depth, bots, quote = null) {
  const [posted] = await query`
    begin immediate;
    insert into room_messages (room, sender, text, depth) select name, ${sender}, ${text}, ${String(depth)} from rooms where name = ${room} returning id;
    insert into room_quotes (message_id, quoted_id)
      select (select max(id) from room_messages where room = ${room}), id from room_messages where room = ${room} and id = ${quote?.id ?? ""};
    insert into room_deliveries (room, bot, message_id, state)
      select room, bot, (select max(id) from room_messages where room = ${room}), 'waiting' from room_members
      where room = ${room} and bot in (select value from json_each(${JSON.stringify(bots)}));
    commit;`;
  if (!posted) throw new Error("This room no longer exists");
  announce();
}

export async function postAnswer(delivery, text, bots) {
  await query`
    begin immediate;
    insert into room_messages (room, sender, text, depth)
      select room, bot, ${text}, ${String(delivery.depth + 1)} from room_deliveries where id = ${String(delivery.id)} and state in ('sending', 'sent');
    insert into room_deliveries (room, bot, message_id, state)
      select room_members.room, room_members.bot, (select max(id) from room_messages where room = room_members.room), 'waiting'
      from room_deliveries as answered join room_members on room_members.room = answered.room
      where answered.id = ${String(delivery.id)} and answered.state in ('sending', 'sent')
        and room_members.bot in (select value from json_each(${JSON.stringify(bots)}));
    create temp table called as select room, bot, ${callIn(text) ?? ""} as text from room_deliveries where id = ${String(delivery.id)} and state in ('sending', 'sent') and ${callIn(text) ?? ""} <> '';
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'room' and ended_at is null and (bot, target) in (select bot, room from called);
    insert into calls (bot, place, target, message, text) select bot, 'room', room, (select max(id) from room_messages where room = called.room), text from called;
    update room_deliveries set state = 'answered' where id = ${String(delivery.id)} and state in ('sending', 'sent');
    commit;`;
  announce();
}

const withQuotes = (rows) => rows.map(({ quoted_id: id, quoted_sender: sender, quoted_text: text, quoted_time: time, quoted_is_cut: isCut, ...message }) => (id ? { ...message, quote: quoteOf({ id, time, text, isCut: Boolean(isCut) }, sender || "User") } : message));

export const readMessages = async (room) => withQuotes(await query`
  select shown.*, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select id, sender, text, created_at as time from room_messages where room = ${room} order by id desc limit 200) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id order by shown.id`);

export const readMessagesBefore = async (room, id, limit) => withQuotes(await query`
  select shown.*, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select id, sender, text, created_at as time from room_messages where room = ${room} and (${id} = '' or id < ${id} + 0) order by id desc limit cast(${String(limit)} as integer)) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id order by shown.id`);

export const readMessagesNear = async (room, id) => withQuotes(await query`
  select room_messages.id, room_messages.sender, room_messages.text, room_messages.created_at as time,
    quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from room_messages left join room_quotes on message_id = room_messages.id left join room_messages as quoted on quoted.id = quoted_id
  where room_messages.room = ${room} and room_messages.id between
    (select min(id) from (select id from room_messages where room = ${room} and id <= ${String(id)} + 0 order by id desc limit 100))
    and (select max(id) from (select id from room_messages where room = ${room} and id >= ${String(id)} + 0 order by id limit 100))
  order by room_messages.id`);

export const readDeliveries = (room) => query`
  select id, bot, state from room_deliveries
  where room = ${room} and (state in ('waiting', 'sending', 'sent')
    or (state in ('failed', 'interrupted') and message_id >= (select max(id) from room_messages where room = ${room} and sender = '')))
  order by id`;

export const readOpenDeliveries = () => query`
  select room_deliveries.id, 'room' as kind, bot, state, sent_at, depth, room_messages.created_at, room_deliveries.room,
    (select json_group_array(room_members.bot) from room_members where room_members.room = room_deliveries.room) as members
  from room_deliveries join room_messages on room_messages.id = message_id
  where state in ('waiting', 'sending', 'sent', 'stopping') and (state <> 'waiting' or (bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses)))
  order by state <> 'stopping', state = 'waiting', room_deliveries.id`;

export const readUnseen = async (id) => withQuotes(await query`
  with current as materialized (
    select *, coalesce((select max(message_id) from room_deliveries as earlier
        where earlier.room = delivery.room and earlier.bot = delivery.bot and earlier.state in ('answered', 'passed') and earlier.id < delivery.id), 0) as seen,
      (select max(id) from room_messages where room = delivery.room and sender = '' and id <= delivery.message_id) as users_last,
      exists (select 1 from bot_conversations as opening where opening.bot = delivery.bot and opening.state <> 'failed' and not exists (
        select 1 from room_deliveries as earlier where earlier.room = delivery.room and earlier.bot = delivery.bot and earlier.state in ('answered', 'passed')
          and earlier.id < delivery.id and earlier.sent_at >= opening.created_at)) as is_new
    from room_deliveries as delivery where id = ${String(id)} and state = 'sending'
  ),
  found as (
    select room_messages.id, sender, text, current.room, count(*) over () as total, sender = current.bot or room_messages.id <= seen as known,
      room_messages.id = users_last as is_users_last,
      row_number() over (order by room_messages.id desc) as place,
      (select json_group_array(bot) from room_members where room_members.room = current.room) as members
    from current join room_messages on room_messages.room = current.room
    where room_messages.id <= current.message_id and (is_new or (sender <> current.bot and room_messages.id > seen))
  )
  select shown.*, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select *, row_number() over (partition by known order by id desc) as place_in_part from found) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id
  where (place <= 30 and (not known or place_in_part <= 10)) or is_users_last order by shown.id`);

export async function claimDelivery(delivery) {
  const [claimed] = await query`
    update room_deliveries set state = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    where id = ${String(delivery.id)} and bot = ${delivery.bot} and state = 'waiting' and bot not in (select bot from occupied_bots) and bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses)
      and not exists (select 1 from messages_in_line join room_messages on room_messages.id = message_id where messages_in_line.bot = room_deliveries.bot and messages_in_line.created_at < room_messages.created_at) returning id`;
  announce();
  return Boolean(claimed);
}

export async function failWaitingDeliveriesOf(bot) {
  await query`update room_deliveries set state = 'failed' where bot = ${bot} and state = 'waiting'`;
  announce();
}

export async function failDeliveriesOf(bot) {
  await query`update room_deliveries set state = 'failed' where bot = ${bot} and state in ('sending', 'sent')`;
  announce();
}

export async function changeDelivery(id, state) {
  await query`
    update room_deliveries set state = ${state}
    where id = ${String(id)} and state in (select value from json_each(${JSON.stringify(previousStates[state])}))`;
  announce();
}
