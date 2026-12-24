import { appHome, exec, notify, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { readBot } from "./team.js";

const script = "mods/bots/changed-instructions.pl";
const longestRun = 2;
const mostTries = 3;

const pathIn = (folder) => `${folder}/.claude/settings.local.json`;

const inShell = (text) => `'${text.replaceAll("'", "'\\''")}'`;

const hookFor = (folder) => ({ type: "command", command: `perl ${inShell(`${appHome()}/${script}`)} "$PPID" ${inShell(folder)} 2>/dev/null || exit 0`, timeout: longestRun });

const isOurs = (hook) => String(hook?.command ?? "").includes(`/${script}`);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

export const tellsInAnyMessage = () => shared("bots.changesInAnyMessage") !== false;

function readSettings(text) {
  const settings = JSON.parse(text);
  const hooks = isObject(settings) ? (settings.hooks ?? {}) : null;
  const groups = isObject(hooks) ? (hooks.UserPromptSubmit ?? []) : null;
  if (!Array.isArray(groups) || !groups.every((group) => Array.isArray(group?.hooks))) throw new Error("It has a format that the app doesn't know");
  return { settings, hooks, groups };
}

function withoutOurs({ settings, hooks, groups }) {
  const kept = groups.filter((group) => !group.hooks.length || !group.hooks.every(isOurs)).map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !isOurs(hook)) }));
  const others = kept.length ? { ...hooks, UserPromptSubmit: kept } : without(hooks, "UserPromptSubmit");
  return Object.keys(others).length ? { ...settings, hooks: others } : without(settings, "hooks");
}

function withOurs(found, hook) {
  const { hooks = {}, ...settings } = withoutOurs(found);
  return { ...settings, hooks: { ...hooks, UserPromptSubmit: [...(hooks.UserPromptSubmit ?? []), { hooks: [hook] }] } };
}

function changed(text, hook) {
  const found = readSettings(text || "{}");
  const ours = found.groups.flatMap((group) => group.hooks).filter(isOurs);
  if (hook ? ours.length === 1 && JSON.stringify(ours[0]) === JSON.stringify(hook) : !ours.length) return null;
  return hook ? withOurs(found, hook) : withoutOurs(found);
}

async function change(folder, hook) {
  const path = pathIn(folder);
  const text = await readTextFile(path);
  const settings = changed(text, hook);
  if (!settings) return;
  if (text === null) await exec("mkdir", ["-p", `${folder}/.claude`]);
  const next = `${JSON.stringify(settings, null, 2)}\n`;
  await writeTextFile(path, next, text);
  if (!Object.keys(settings).length && (await readTextFile(path)) === next) await exec("rm", [path]);
}

async function changeAgain(folder, hook, tries = mostTries) {
  try {
    await change(folder, hook);
  } catch (error) {
    if (tries === 1 || error instanceof SyntaxError) throw error;
    await changeAgain(folder, hook, tries - 1);
  }
}

export async function followHook({ name, folder, agent }) {
  const hook = agent === "claude" && tellsInAnyMessage() ? hookFor(folder) : null;
  try {
    await changeAgain(folder, hook);
  } catch (error) {
    notify({ title: `Couldn't change the Claude Code settings of ${name}`, body: `${pathIn(folder)}: ${error.message}`, level: "error" });
  }
}

export async function tellInAnyMessage(value) {
  setShared("bots.changesInAnyMessage", value);
  await Promise.all(Object.keys(shared("bots.agents") ?? {}).map(readBot).map(followHook));
}
