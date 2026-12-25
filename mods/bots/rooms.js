import { setShared, shared } from "herdr";
import { callIn } from "./calls.js";
import { query } from "./database.js";
import { quoteOf } from "./quotes.js";
import { movedKey } from "./conversations.js";
import { calledInReply } from "./markdown-names.js";
import { calledNames, everyone } from "./mentions.js";
import { namesOf, shownName } from "./names.js";
import { selectBot, selectRoom, selectedRoom } from "./team.js";

export const longestTurn = 120000;
export const deepestAnswer = 3;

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

export const ignoredCall = (bot) => `${shownName(bot)} wasn't called: the bots called each other too many times in a row.`;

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

export function inCalledOrder(text, bots) {
  const written = calledNames(text);
  const placeOf = (bot) => Math.min(...namesOf(bot).map((name) => written.indexOf(name.toLowerCase())).filter((place) => place >= 0));
  return bots.toSorted((first, second) => (placeOf(first) === placeOf(second) ? 0 : placeOf(first) - placeOf(second)));
}

export async function postMessage(room, sender, text, depth, bots, quote = null) {
  const [posted] = await query`
    begin immediate;
    insert into room_messages (room, sender, text, depth) select name, ${sender}, ${text}, ${String(depth)} from rooms where name = ${room};
    create temp table posted as select max(id) as id, room from room_messages where room = ${room} and exists (select 1 from rooms where name = ${room}) group by room;
    insert into room_quotes (message_id, quoted_id)
      select (select max(id) from room_messages where room = ${room}), id from room_messages where room = ${room} and id = ${quote?.id ?? ""};
    create temp table called as select value as bot, key as place from json_each(${JSON.stringify(inCalledOrder(text, bots))}), posted
      where exists (select 1 from room_members where room_members.room = posted.room and room_members.bot = value);
    create temp table joined as select min(id) as delivery, bot from room_deliveries
      where room = (select room from posted) and state = 'waiting' and bot in (select bot from called) group by bot;
    insert or ignore into room_turns (delivery, turn, first_message, place) select id, message_id, message_id, 0 from room_deliveries where id in (select delivery from joined);
    create temp table turns as select distinct turn from room_turns where delivery in (select delivery from joined);
    create temp table chosen as select coalesce((select min(turn) from turns), id) as turn, id as message, room, (select coalesce(max(place), 0) from room_turns where turn in (select turn from turns)) as last from posted;
    update room_turns set turn = (select turn from chosen) where turn in (select turn from turns);
    update room_deliveries set message_id = (select message from chosen) where id in (select delivery from joined);
    insert into room_deliveries (room, bot, message_id, state) select room, bot, message, 'waiting' from called, chosen where bot not in (select bot from joined) order by place;
    insert into room_turns (delivery, turn, first_message, place)
      select room_deliveries.id, chosen.turn, message, called.place + 1 + last
      from chosen join room_deliveries on message_id = message and room_deliveries.room = chosen.room and state = 'waiting' join called on called.bot = room_deliveries.bot
      where room_deliveries.bot not in (select bot from joined);
    insert or ignore into room_calls (message, delivery) select message_id, id from room_deliveries where message_id = (select message from chosen);
    commit;
    select id from posted;`;
  if (!posted) throw new Error("This room no longer exists");
  announce();
}

export async function postAnswer(delivery, text, bots) {
  await query`
    begin immediate;
    insert into room_messages (room, sender, text, depth)
      select room, bot, ${text}, ${String(delivery.depth + 1)} from room_deliveries where id = ${String(delivery.id)} and state in ('sending', 'sent');
    create temp table posted as select (select max(id) from room_messages where room = room_deliveries.room) as id, room from room_deliveries where id = ${String(delivery.id)} and state in ('sending', 'sent');
    create temp table called as select value as bot, key as place from json_each(${JSON.stringify(inCalledOrder(text, bots))}), posted
      where exists (select 1 from room_members where room_members.room = posted.room and room_members.bot = value);
    create temp table joined as select min(id) as delivery, bot from room_deliveries
      where room = (select room from posted) and state = 'waiting' and bot in (select bot from called) group by bot;
    insert or ignore into room_turns (delivery, turn, first_message, place) select id, message_id, message_id, 0 from room_deliveries where id in (select delivery from joined);
    create temp table turns as select distinct turn from room_turns where delivery in (select delivery from joined)
      union select turn from room_turns where delivery = ${String(delivery.id)} and exists (select 1 from called)
        and exists (select 1 from room_line where room_line.turn = room_turns.turn and room_line.state = 'waiting');
    create temp table chosen as select coalesce((select min(turn) from turns), id) as turn, id as message, room, (select coalesce(max(place), 0) from room_turns where turn in (select turn from turns)) as last from posted;
    update room_turns set turn = (select turn from chosen) where turn in (select turn from turns);
    update room_deliveries set message_id = (select message from chosen) where id in (select delivery from joined);
    insert into room_deliveries (room, bot, message_id, state) select room, bot, message, 'waiting' from called, chosen where bot not in (select bot from joined) order by place;
    insert into room_turns (delivery, turn, first_message, place)
      select room_deliveries.id, chosen.turn, message, called.place + 1 + last
      from chosen join room_deliveries on message_id = message and room_deliveries.room = chosen.room and state = 'waiting' join called on called.bot = room_deliveries.bot
      where room_deliveries.bot not in (select bot from joined);
    insert or ignore into room_calls (message, delivery) select message_id, id from room_deliveries where message_id = (select message from chosen);
    create temp table user_call as select room, bot, ${callIn(text) ?? ""} as text from room_deliveries where id = ${String(delivery.id)} and state in ('sending', 'sent') and ${callIn(text) ?? ""} <> '';
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where place = 'room' and ended_at is null and (bot, target) in (select bot, room from user_call);
    insert into calls (bot, place, target, message, text) select bot, 'room', room, (select max(id) from room_messages where room = user_call.room), text from user_call;
    update room_deliveries set state = 'answered' where id = ${String(delivery.id)} and state in ('sending', 'sent');
    commit;`;
  announce();
}

const withQuotes = (rows) => rows.map(({ quoted_id: id, quoted_sender: sender, quoted_text: text, quoted_time: time, quoted_is_cut: isCut, ...message }) => (id ? { ...message, quote: quoteOf({ id, time, text, isCut: Boolean(isCut) }, sender || "User") } : message));

function withIgnoredCalls({ depth, ...message }, members) {
  if (depth <= deepestAnswer) return message;
  const ignored = mentionedBots(message.text, members.filter((member) => member !== message.sender), { canCallAll: false, isReply: true });
  return ignored.length ? { ...message, ignored } : message;
}

const messagesOf = (room, rows) => withQuotes(rows).map((message) => withIgnoredCalls(message, roomMembers(room)));

export const readMessages = async (room) => messagesOf(room, await query`
  select shown.*, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select id, sender, text, depth, created_at as time from room_messages where room = ${room} order by id desc limit 200) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id order by shown.id`);

export const readMessagesBefore = async (room, id, limit) => messagesOf(room, await query`
  select shown.*, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select id, sender, text, depth, created_at as time from room_messages where room = ${room} and (${id} = '' or id < ${id} + 0) order by id desc limit cast(${String(limit)} as integer)) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id order by shown.id`);

export const readMessagesNear = async (room, id) => messagesOf(room, await query`
  select room_messages.id, room_messages.sender, room_messages.text, room_messages.depth, room_messages.created_at as time,
    quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from room_messages left join room_quotes on message_id = room_messages.id left join room_messages as quoted on quoted.id = quoted_id
  where room_messages.room = ${room} and room_messages.id between
    (select min(id) from (select id from room_messages where room = ${room} and id <= ${String(id)} + 0 order by id desc limit 100))
    and (select max(id) from (select id from room_messages where room = ${room} and id >= ${String(id)} + 0 order by id limit 100))
  order by room_messages.id`);

export const readDeliveries = (room) => query`
  select id, bot, state, turn, place, sent_at from room_line
  where room = ${room} and (state in ('waiting', 'sending', 'sent')
    or (state in ('failed', 'interrupted') and message_id >= (select max(id) from room_messages where room = ${room} and sender = '')))
  order by id`;

export const readOpenDeliveries = () => query`
  select id, 'room' as kind, bot, state, sent_at, depth, created_at, room, turn, place,
    (select json_group_array(room_members.bot) from room_members where room_members.room = room_line.room) as members
  from room_line
  where state in ('waiting', 'sending', 'sent', 'stopping') and (state <> 'waiting' or (bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses)))
  order by state <> 'stopping', state = 'waiting', id`;

export const readUnseen = async (id) => withQuotes(await query`
  begin;
  create temp table current as
    select *, coalesce((select max(read_to) from room_line as other
        where other.room = delivery.room and other.bot = delivery.bot and other.state in ('answered', 'passed') and other.id <> delivery.id), 0) as seen,
      (select max(id) from room_messages where room = delivery.room and sender = '' and id <= delivery.read_to) as users_last,
      (select max(id) from room_messages where room = delivery.room and sender = '' and id <= delivery.first_message) as users_first,
      exists (select 1 from bot_conversations as opening where opening.bot = delivery.bot and opening.state <> 'failed' and not exists (
        select 1 from room_line as other where other.room = delivery.room and other.bot = delivery.bot and other.state in ('answered', 'passed')
          and other.id <> delivery.id and other.read_to > 0 and other.sent_at >= opening.created_at)) as is_new
    from room_line as delivery where id = ${String(id)} and state = 'sending';
  create temp table called as
    select id, state, message_id, first_message from room_deliveries left join room_turns on delivery = id
    where room = (select room from current) and bot = (select bot from current);
  create temp table calls_to_bot as
    select message_id as message, id as delivery, state from called union select first_message, id, state from called where first_message is not null
    union select message, id, state from called join room_calls on room_calls.delivery = id;
  create temp table unanswered as
    select message, max(calls_to_bot.delivery = (select id from current)) as is_own from calls_to_bot
    where (state = 'waiting' or calls_to_bot.delivery = (select id from current)) and not exists (
      select 1 from room_shown join called on called.id = room_shown.delivery
      where room_shown.message = calls_to_bot.message and called.state in ('answered', 'passed') and called.id <> calls_to_bot.delivery and (called.id < calls_to_bot.delivery or was_waiting))
    group by message;
  commit;
  with found as (
    select room_messages.id, sender, text, current.room, count(*) over () as total, sender = current.bot or (room_messages.id <= seen and room_messages.id not in (select message from unanswered)) as known,
      room_messages.id in (users_last, users_first) as is_users_last, room_messages.id = first_message as is_first,
      room_messages.id in (select message from unanswered where is_own) as is_own, room_messages.id in (select message from unanswered) as is_call,
      room_messages.id in (select message from calls_to_bot) as has_called,
      (select json_group_array(bot) from room_calls join room_deliveries on room_deliveries.id = delivery where message = room_messages.id) as receivers,
      row_number() over (order by room_messages.id desc) as place,
      (select json_group_array(bot) from room_members where room_members.room = current.room) as members
    from current join room_messages on room_messages.room = current.room
    where room_messages.id <= current.read_to and (is_new or (sender <> current.bot and room_messages.id > seen) or room_messages.id in (select message from unanswered))
  )
  select shown.*, length(cast(shown.text as blob)) + coalesce(length(cast(substr(quoted.text, 1, 6100) as blob)), 0) as size, quoted.id as quoted_id, quoted.sender as quoted_sender, substr(quoted.text, 1, 6100) as quoted_text, length(quoted.text) > 6100 as quoted_is_cut, quoted.created_at as quoted_time
  from (select *, row_number() over (partition by known order by id desc) as place_in_part from found) as shown
  left join room_quotes on message_id = shown.id left join room_messages as quoted on quoted.id = quoted_id
  where (place <= 30 and (not known or place_in_part <= 10)) or is_users_last or is_call order by shown.id`);

export async function claimDelivery(delivery, absent = []) {
  const [claimed] = await query`
    begin immediate;
    create temp table claimed as select id, message_id, room from room_deliveries
    where id = ${String(delivery.id)} and bot = ${delivery.bot} and state = 'waiting' and bot not in (select bot from occupied_bots) and bot not in (select bot from restarting_bots) and not exists (select 1 from delivery_pauses)
      and not exists (select 1 from messages_in_line join room_line on room_line.id = room_deliveries.id where messages_in_line.bot = room_deliveries.bot and messages_in_line.created_at < room_line.created_at)
      and not exists (select 1 from room_line as own join room_line as other on other.turn = own.turn and other.room = own.room
        where own.id = room_deliveries.id and other.id <> own.id and other.state in ('sending', 'sent') and other.bot not in (select value from json_each(${JSON.stringify(absent)}))
          and other.sent_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${`-${longestTurn / 1000} seconds`}));
    update room_deliveries set state = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id in (select id from claimed);
    insert into room_turns (delivery, turn, first_message, place, read_to)
      select id, message_id, message_id, 0, (select max(id) from room_messages where room = claimed.room) from claimed where true
      on conflict (delivery) do update set read_to = excluded.read_to;
    commit;
    select id from claimed;`;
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

export async function keepShown(id, shown, later) {
  await query`
    begin immediate;
    delete from room_shown where delivery = ${String(id)};
    delete from room_later where delivery = ${String(id)};
    insert into room_shown (message, delivery, was_waiting) select value ->> 0, ${String(id)} + 0, value ->> 1 from json_each(${JSON.stringify(shown)});
    insert into room_later (delivery, message) select ${String(id)} + 0, value from json_each(${JSON.stringify(later)});
    commit;`;
}

export async function endUnsent(id) {
  await query`
    begin immediate;
    update room_turns set read_to = 0 where delivery = ${String(id)} and exists (select 1 from room_deliveries where id = ${String(id)} and state in ('sending', 'stopping'));
    update room_deliveries set state = case state when 'sending' then 'passed' else 'stopped' end where id = ${String(id)} and state in ('sending', 'stopping');
    commit;`;
  announce();
}

export async function changeDelivery(id, state) {
  await query`
    update room_deliveries set state = ${state}
    where id = ${String(id)} and state in (select value from json_each(${JSON.stringify(previousStates[state])}))`;
  announce();
}
