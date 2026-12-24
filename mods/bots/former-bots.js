import { setShared, shared } from "herdr";
import { loadChoices } from "./choices.js";
import { query } from "./database.js";
import { answerDraft, chatDraft, forgetDraft, noteDraft, profileDraft, readDraft } from "./drafts.js";
import { loadProfiles } from "./profiles.js";
import { quoteKey, readQuote } from "./quotes.js";

const pins = () => shared("bots.pinned") ?? [];
const readTimes = () => shared("bots.read") ?? {};
const fieldDrafts = { note: noteDraft, profileFields: profileDraft, answer: answerDraft };

function readShared(name) {
  const found = { draft: readDraft(chatDraft(name)), quote: readQuote(chatDraft(name)), pinned: pins().includes(name) || null, read: readTimes()[name] ?? null, ...Object.fromEntries(Object.entries(fieldDrafts).map(([field, keyOf]) => [field, readDraft(keyOf(name))])) };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null));
}

function clearShared(name, kept) {
  const { [name]: _read, ...others } = readTimes();
  forgetDraft(chatDraft(name), kept.draft);
  forgetDraft(quoteKey(chatDraft(name)), kept.quote);
  Object.entries(fieldDrafts).forEach(([field, keyOf]) => forgetDraft(keyOf(name), kept[field] ?? null));
  if (kept.pinned) setShared("bots.pinned", pins().filter((key) => key !== name));
  if (readTimes()[name] === kept.read) setShared("bots.read", others);
}

export const loadKept = () => Promise.all([loadProfiles(), loadChoices()]);

export async function moveAside(name, more = {}) {
  const kept = { ...readShared(name), ...more };
  await query`
    begin immediate;
    insert into former_bots (bot, data)
      with kept as (select ${JSON.stringify(kept)} as data)
      select ${name}, json_patch(data, json_object(
        'profile', json((select json_object('role', role, 'description', description, 'reports_to', reports_to, 'color', color, 'body', body, 'extra', extra) from bot_profiles where bot = ${name})),
        'name', (select name from bot_names where bot = ${name} and state = 'current'),
        'category', (select category from bot_categories where bot = ${name}),
        'models', json((select nullif(json_group_array(json_object('agent', agent, 'model', model, 'effort', effort, 'label', label)), '[]') from bot_models where bot = ${name}))))
      from kept where data <> '{}' or ${name} in (select bot from bot_profiles union select bot from bot_categories union select bot from bot_models union select bot from bot_names where state = 'current');
    delete from bot_profiles where bot = ${name};
    delete from bot_categories where bot = ${name};
    delete from bot_models where bot = ${name};
    update bot_names set state = 'left' where bot = ${name};
    commit;`;
  clearShared(name, kept);
}

export async function setAside(name) {
  await moveAside(name);
  await loadKept();
}
