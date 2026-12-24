import { query } from "./database.js";
import { beginningOf } from "./requests.js";

const longestBeginning = 120;
let version = 0;
let lastOutside = null;

export const messagesVersion = () => version;

export function announceMessages() {
  version += 1;
}

export function followLastMessage(last) {
  if (last !== lastOutside) announceMessages();
  lastOutside = last;
}

export const readOpenMessages = () => query`
  select id, sender, receiver, text, state, created_at, sent_at,
    exists (select 1 from room_deliveries where bot = receiver and state in ('sending', 'sent', 'stopping')) as in_room,
    exists (select 1 from task_runs where bot = receiver and state = 'stopping') as is_stopping,
    exists (select 1 from task_runs where bot = receiver and state in ('sending', 'sent')) as in_card,
    receiver in (select bot from restarting_bots) as is_restarting,
    exists (select 1 from work_in_line where bot = receiver and work_in_line.created_at < bot_messages.created_at) as is_behind
  from bot_messages
  where state = 'sending' or id in (select min(id) from bot_messages where state = 'waiting' group by receiver) order by id`;

export async function claimMessage({ id }, keepsLine) {
  const [claimed] = await query`
    update bot_messages set state = 'sending', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), wait = null
    where id = ${String(id)} and state = 'waiting' and not exists (select 1 from delivery_pauses)
      and receiver not in (select bot from room_deliveries where state in ('sending', 'sent', 'stopping'))
      and receiver not in (select bot from task_runs where state = 'stopping')
      and (${String(keepsLine)} = 'false' or receiver in (select bot from task_runs where state in ('sending', 'sent')) or (receiver not in (select bot from restarting_bots)
        and not exists (select 1 from work_in_line where bot = receiver and work_in_line.created_at < bot_messages.created_at))) returning id`;
  return Boolean(claimed);
}

export const giveBackMessage = ({ id }) => query`update bot_messages set state = 'waiting', sent_at = null where id = ${String(id)} and state = 'sending'`;

export async function keepWaits(waits) {
  if (!waits.length) return;
  await query`
    update bot_messages set looked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      wait = (select value ->> 'wait' from json_each(${JSON.stringify(waits)}) where value ->> 'bot' = receiver)
    where state = 'waiting' and receiver in (select value ->> 'bot' from json_each(${JSON.stringify(waits)}))`;
}

export async function markMessageSent(id) {
  await query`update bot_messages set state = 'sent' where id = ${String(id)} and state in ('sending', 'doubt')`;
  announceMessages();
}

const problems = {
  failed: ({ id, receiver }, problem) => `Your message ${id} to ${receiver} may not have arrived: ${problem}`,
  removed: ({ id, receiver }) => `Your message ${id} was not sent: there is no bot named ${receiver} anymore.`,
  replaced: ({ id, receiver }) => `Your message ${id} to ${receiver} may not have arrived: a new bot took that name.`,
  doubt: ({ id, receiver }) => `Your message ${id} to ${receiver} may have arrived or not. Ask ${receiver} before you send it again.`,
  unstarted: ({ id, receiver }) => `Your message ${id} to ${receiver} may have arrived or not: Herdr sent it, but ${receiver} didn't start to work, and the message isn't in its conversation. Ask ${receiver} before you send it again.`,
};

export async function endMessage(message, reason, problem = "") {
  const notice = `${problems[reason](message, problem)}\nIt began with: ${beginningOf(message.text, longestBeginning)}`;
  await query`
    begin immediate;
    create temp table ended as select id, sender from bot_messages where id = ${String(message.id)} and state in ('waiting', 'sending');
    update bot_messages set state = ${["doubt", "unstarted"].includes(reason) ? "doubt" : "failed"}, wait = null where id in (select id from ended);
    insert into bot_messages (sender, receiver, text) select '', sender, ${notice} from ended where sender <> '';
    commit`;
  announceMessages();
}

export async function endMessagesOf(receiver) {
  const messages = await query`select id, receiver, text from bot_messages where receiver = ${receiver} and state in ('waiting', 'sending') order by id`;
  for (const message of messages) await endMessage(message, "replaced");
}
