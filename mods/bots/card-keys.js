import { query } from "./database.js";

const validPrefix = /^[A-Za-z][A-Za-z0-9]{1,9}$/;

export const withKey = ({ key }, text) => [key, text].filter(Boolean).join(" · ");

export const prefixFrom = (text) => text.trim().toUpperCase();

export function problemWithPrefix(text) {
  const typed = text.trim();
  if (!typed || validPrefix.test(typed)) return null;
  return "Use 2 to 10 letters and numbers, without accents, and start with a letter";
}

export async function readPrefix() {
  const [saved] = await query`select prefix from card_counts where board = ''`;
  return saved?.prefix ?? "";
}

export async function savePrefix(text) {
  const problem = problemWithPrefix(text);
  if (problem) throw new Error(problem);
  await query`
    begin immediate;
    insert or ignore into card_counts (board, last) values ('', coalesce((select seq from sqlite_sequence where name = 'tasks'), 0));
    update card_counts set prefix = ${prefixFrom(text)} where board = '';
    commit;`;
}

export async function numberOldCards() {
  const [unnumbered] = await query`select 1 from tasks where id not in (select task from card_numbers) limit 1`;
  if (!unnumbered) return;
  await query`insert into card_numbers (task, number) select id, id from tasks where id not in (select task from card_numbers)`;
}
