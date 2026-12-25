import { setShared, shared } from "herdr";
import { query } from "./database.js";

export const permissionChoices = [
  {
    id: "board",
    label: "Manage the board",
    allowed: (name) => `${name} can create cards for any bot, and change, assign and move any card.`,
    refused: (name) => `${name} can create cards for itself, and change and move only its own.`,
  },
  {
    id: "models",
    label: "Change models",
    allowed: (name) => `${name} can change the model and the thinking level of any bot that runs on Claude Code, Devin or Antigravity.`,
    refused: (name) => `${name} can't change the model of a bot, not even its own.`,
  },
  {
    id: "profiles",
    label: "Change roles and categories",
    allowed: (name) => `${name} can change the role and the category of any bot.`,
    refused: (name) => `${name} can't change the role or the category of a bot, not even its own.`,
  },
  {
    id: "notes",
    label: "Manage team notes",
    allowed: (name) => `${name} can edit and remove any team note, and bring back the ones that a bot removed.`,
    refused: (name) => `${name} can't edit or remove a team note, not even its own.`,
  },
  {
    id: "approval",
    label: "Record your approval",
    allowed: (name) => `${name} can record on a card that you approved it in a chat, with your words.`,
    refused: (name) => `${name} can't record that you approved a card.`,
  },
  {
    id: "power",
    label: "Start and stop bots",
    allowed: (name) => `${name} can start any other bot, and stop it at once, also in the middle of its work.`,
    refused: (name) => `${name} can't start or stop a bot.`,
  },
];

export const hasPermission = (name, permission) => Boolean(shared("bots.permissions")?.[name]?.includes(permission));

export async function loadPermissions(read = query) {
  const rows = await read`select bot, json_group_array(permission) as permissions from (select bot, permission from bot_permissions order by bot, permission) group by bot`;
  const permissions = Object.fromEntries(rows.map((row) => [row.bot, JSON.parse(row.permissions)]));
  if (JSON.stringify(permissions) !== JSON.stringify(shared("bots.permissions"))) setShared("bots.permissions", permissions);
}

export async function allow(name, permission) {
  await query`insert or ignore into bot_permissions (bot, permission) values (${name}, ${permission})`;
  await loadPermissions();
}

export async function refuse(name, permission) {
  await query`
    begin immediate;
    delete from bot_permissions where bot = ${name} and permission = ${permission};
    update model_changes set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where ${permission} = 'models' and author_kind = 'bot' and author = ${name} and state = 'waiting';
    update bot_orders set state = 'dropped', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where ${permission} = 'power' and author = ${name} and state = 'waiting';
    commit;`;
  await loadPermissions();
}

export const forgetMissingBots = (names) => query`
  begin immediate;
  delete from bot_permissions where bot not in (select value from json_each(${JSON.stringify(names)}));
  delete from bot_extra_folders where bot not in (select value from json_each(${JSON.stringify(names)}));
  commit;`;

export const forgetPermissions = (name) => query`
  begin immediate;
  delete from bot_permissions where bot = ${name};
  delete from bot_extra_folders where bot = ${name};
  commit;`;
