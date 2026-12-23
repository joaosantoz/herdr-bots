const { query } = await import("../../mods/bots/database.js");

export const keepConversation = () =>
  query`create trigger if not exists same_conversation after insert on task_runs begin insert into bot_conversations (bot, agent, run, state, created_at) values (new.bot, coalesce((select agent from bots where name = new.bot), 'claude'), new.id, 'open', '9999'); end`;
