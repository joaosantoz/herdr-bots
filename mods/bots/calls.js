import { setShared, shared } from "herdr";
import { query } from "./database.js";
import { isQuoted, withoutCode } from "./mentions.js";

const longestText = 2000;
const key = "bots.userName";

export const userName = () => shared(key)?.name ?? "";

export const nameSince = () => Date.parse(shared(key)?.since);

export const saveUserName = (name) => setShared(key, name ? { name, since: new Date().toISOString() } : null);

export const callsVersion = () => `${shared("bots.callsVersion") ?? 0} ${userName()}`;

export const announceCalls = () => setShared("bots.callsVersion", (shared("bots.callsVersion") ?? 0) + 1);

const paragraphOf = (lines, place) => {
  const before = lines.slice(0, place).findLastIndex((line) => !line.trim());
  const after = lines.findIndex((line, index) => index > place && !line.trim());
  return lines.slice(before + 1, after < 0 ? lines.length : after).join("\n").trim();
};

export function callIn(text) {
  const name = userName();
  if (!name) return null;
  const mark = new RegExp(`(?:^|[^\\w@./-])@${name}(?![\\w-])`, "im");
  if (!mark.test(text)) return null;
  const lines = text.split("\n");
  const place = withoutCode(text).split("\n").findLastIndex((line) => !isQuoted(line) && mark.test(line));
  return place < 0 ? null : paragraphOf(lines, place).slice(0, longestText);
}

export const readOpenCalls = (read = query) => read`select id, bot, place, target, case place when 'card' then (select coalesce(key, 'Card ' || number) from card_keys where card_keys.task = target) end as card, message, text, created_at as since from calls where ended_at is null order by id`;

export async function endCall(id) {
  await query`update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ${String(id)} and ended_at is null`;
  announceCalls();
}

export async function endCallsOf(bot) {
  await query`update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where bot = ${bot} and ended_at is null`;
  announceCalls();
}

export async function endChatCall(bot, message) {
  await query`update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where bot = ${bot} and place = 'chat' and message = ${message} and ended_at is null`;
  announceCalls();
}

export async function openChatCall(bot, { id, time, text, isCut }) {
  const [{ count }] = await query`
    begin immediate;
    create temp table wanted as select ${id} as message where not exists (select 1 from calls where bot = ${bot} and place = 'chat' and message = ${id})
      and not (${isCut ? "1" : ""} <> '' and (
        exists (select 1 from room_deliveries where bot = ${bot} and state in ('sending', 'sent', 'stopping') and sent_at <= ${time})
        or exists (select 1 from room_messages where sender = ${bot} and created_at >= ${time} and instr(text, ${text}) > 0)));
    update calls set ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where bot = ${bot} and place = 'chat' and ended_at is null and exists (select 1 from wanted);
    insert into calls (bot, place, target, message, text, created_at) select ${bot}, 'chat', ${bot}, message, ${text}, ${time} from wanted;
    commit;
    select count(*) as count from calls where bot = ${bot} and place = 'chat' and message = ${id};`;
  announceCalls();
  return count > 0;
}
