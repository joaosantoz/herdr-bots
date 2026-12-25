import { exec, readTextFile, setShared, shared, writeTextFile } from "herdr";
import { query } from "./database.js";
import { botsRoot } from "./team.js";

const noChoice = { model: "", effort: "", label: "" };

export const readChoice = (name, agent) => shared("bots.models")?.[name]?.[agent] ?? noChoice;

export const sameChoice = (first, second) => first.model === second.model && first.effort === second.effort;

export async function loadChoices(read = query) {
  const rows = await read`select bot, agent, model, effort, label from bot_models order by bot, agent`;
  const choices = rows.reduce((found, { bot, agent, ...choice }) => ({ ...found, [bot]: { ...found[bot], [agent]: choice } }), {});
  if (JSON.stringify(choices) !== JSON.stringify(shared("bots.models"))) setShared("bots.models", choices);
}

export async function saveChoice(name, agent, { model, effort, label }) {
  await query`
    insert or replace into bot_models (bot, agent, model, effort, label)
    values (${name}, ${agent}, ${model}, ${effort}, ${label})`;
  await loadChoices();
}

async function droidSettings(name, { model, effort }) {
  const folder = `${botsRoot()}/.droid`;
  const path = `${folder}/${name}.json`;
  const created = await exec("mkdir", ["-p", folder]);
  if (created.code !== 0) throw new Error(created.stderr.trim());
  await writeTextFile(path, JSON.stringify({ model, ...(effort && { reasoningEffort: effort }) }), await readTextFile(path));
  return ["--settings", path];
}

const options = {
  claude: (_name, { model, effort }) => [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])],
  devin: (_name, { effort }) => ["--model", effort],
  antigravity: (_name, { effort }) => ["--model", effort],
  droid: droidSettings,
};

export async function choiceOptions(name, agent) {
  const [choice] = await query`select model, effort from bot_models where bot = ${name} and agent = ${agent}`;
  if (!choice || sameChoice(choice, noChoice)) return [];
  return options[agent](name, choice);
}
