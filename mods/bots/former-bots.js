import { setShared, shared } from "herdr";
import { loadChoices } from "./choices.js";
import { query } from "./database.js";
import { chatDraft, forgetDraft, readDraft } from "./drafts.js";
import { loadProfiles } from "./profiles.js";
import { quoteKey, readQuote } from "./quotes.js";

const pins = () => shared("bots.pinned") ?? [];
const readTimes = () => shared("bots.read") ?? {};

function readShared(name) {
  const found = { draft: readDraft(chatDraft(name)), quote: readQuote(chatDraft(name)), pinned: pins().includes(name) || null, read: readTimes()[name] ?? null };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null));
}

function clearShared(name) {
  const { [name]: _read, ...others } = readTimes();
  forgetDraft(chatDraft(name));
  forgetDraft(quoteKey(chatDraft(name)));
  if (pins().includes(name)) setShared("bots.pinned", pins().filter((key) => key !== name));
  if (name in readTimes()) setShared("bots.read", others);
}

export async function setAside(name) {
  const kept = JSON.stringify(readShared(name));
  await query`
    begin immediate;
    insert into former_bots (bot, data)
      with kept as (select ${kept} as data)
      select ${name}, json_patch(data, json_object(
        'profile', (select json_object('role', role, 'description', description, 'reports_to', reports_to, 'color', color, 'body', body, 'extra', extra) from bot_profiles where bot = ${name}),
        'category', (select category from bot_categories where bot = ${name}),
        'models', (select json(nullif(json_group_array(json_object('agent', agent, 'model', model, 'effort', effort, 'label', label)), '[]')) from bot_models where bot = ${name})))
      from kept where data <> '{}' or ${name} in (select bot from bot_profiles union select bot from bot_categories union select bot from bot_models);
    delete from bot_profiles where bot = ${name};
    delete from bot_categories where bot = ${name};
    delete from bot_models where bot = ${name};
    commit;`;
  clearShared(name);
  await Promise.all([loadProfiles(), loadChoices()]);
}
