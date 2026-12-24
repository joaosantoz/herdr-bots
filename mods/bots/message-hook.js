import { exists } from "fs/promises";
import { appHome, exec, notify, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { shownName } from "./names.js";
import { recordHook, recordsAreOn } from "./permission-records.js";
import { readBot } from "./team.js";

const changes = "mods/bots/changed-instructions.pl";
const records = "mods/bots/request-record.pl";
const longestRun = 2;
const mostTries = 3;
const events = { UserPromptSubmit: changes, Interrupt: changes, PermissionRequest: records };
const removeEmpty = 'kept=$(mktemp "$1.XXXXXX") || exit 0; mv "$1" "$kept" || exec rm "$kept"; [ "$(cat "$kept")" != "{}" ] || exec rm "$kept"; mv -n "$kept" "$1"';

const pathIn = (folder) => `${folder}/.claude/settings.local.json`;

const inShell = (text) => `'${text.replaceAll("'", "'\\''")}'`;

const hookFor = (folder) => ({ type: "command", command: `perl ${inShell(`${appHome()}/${changes}`)} "$PPID" ${inShell(folder)} 2>/dev/null || exit 0`, timeout: longestRun });

const isOurs = (hook) => [changes, records].some((script) => String(hook?.command ?? "").includes(`/${script}`));

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const tellsInAnyMessage = () => shared("bots.changesInAnyMessage") !== false;

function readSettings(text) {
  const settings = JSON.parse(text || "{}");
  const hooks = isObject(settings) ? (settings.hooks ?? {}) : null;
  const lists = isObject(hooks) ? Object.keys(events).map((event) => hooks[event] ?? []) : [null];
  if (!lists.every((groups) => Array.isArray(groups) && groups.every((group) => Array.isArray(group?.hooks)))) throw new Error("It has a format that the app doesn't know");
  return { ...settings, hooks };
}

const othersIn = (groups) => groups.filter((group) => !group.hooks.length || !group.hooks.every(isOurs)).map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !isOurs(hook)) }));

const added = (hook) => (hook ? [{ hooks: [hook] }] : []);

function withHooks({ hooks, ...settings }, wanted) {
  const lists = Object.keys(events).map((event) => [event, [...othersIn(hooks[event] ?? []), ...added(wanted[events[event]])]]);
  const next = Object.fromEntries(Object.entries({ ...hooks, ...Object.fromEntries(lists) }).filter(([event, groups]) => !(event in events) || groups.length));
  return Object.keys(next).length ? { ...settings, hooks: next } : settings;
}

function isInPlace({ hooks }, wanted) {
  return Object.entries(events).every(([event, script]) => JSON.stringify((hooks[event] ?? []).flatMap((group) => group.hooks).filter(isOurs)) === JSON.stringify(wanted[script] ? [wanted[script]] : []));
}

async function change({ name, folder }) {
  const path = pathIn(folder);
  const text = await readTextFile(path);
  const isClaude = readBot(name).agent === "claude";
  const wanted = { [changes]: isClaude && tellsInAnyMessage() ? hookFor(folder) : null, [records]: isClaude && recordsAreOn() ? recordHook(folder) : null };
  if (!Object.values(wanted).some(Boolean) && ![changes, records].some((script) => text?.includes(script))) return;
  const settings = readSettings(text);
  if (isInPlace(settings, wanted)) return;
  if ((await exec("sh", ["-c", '[ -L "$1" ]', "sh", path])).code === 0) throw new Error("It is a link to another file, so the app didn't change it");
  if (text === null) await exec("mkdir", [`${folder}/.claude`]);
  const next = withHooks(settings, wanted);
  await writeTextFile(path, `${JSON.stringify(next, null, 2)}\n`, text);
  if (!Object.keys(next).length) await exec("sh", ["-c", removeEmpty, "sh", path]);
}

async function changeAgain(bot, tries = mostTries) {
  try {
    await change(bot);
  } catch (error) {
    if (tries === 1 || error instanceof SyntaxError) throw error;
    await changeAgain(bot, tries - 1);
  }
}

export async function followHook(bot) {
  if (!(await exists(bot.folder))) return;
  try {
    await changeAgain(bot);
  } catch (error) {
    notify({ title: `Couldn't change the Claude Code settings of ${shownName(bot.name)}`, body: `${pathIn(bot.folder)}: ${error.message}`, level: "error" });
  }
}

const followEveryBot = () => Promise.all(Object.keys(shared("bots.agents") ?? {}).map(readBot).map(followHook));

export async function tellInAnyMessage(value) {
  setShared("bots.changesInAnyMessage", value);
  await followEveryBot();
}

export async function keepRequestRecords(value) {
  setShared("bots.requestRecords", value);
  await followEveryBot();
}
