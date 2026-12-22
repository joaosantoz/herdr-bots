import { exists, readdir } from "fs/promises";
import { exec, readTextFile, writeTextFile } from "herdr";
import { readChoice } from "./choices.js";
import { folderName } from "./create.js";
import { lookChoices, lookOf } from "./look.js";
import { readProfile } from "./profiles.js";
import { botsRoot, readBot } from "./team.js";

const instructionsFile = "AGENTS.md";
const settingsFile = "template.json";
const longestField = 4000;
const agentPattern = /^[a-z0-9_-]{1,32}$/;
const textFields = ["role", "description", "model", "effort", "label"];

const templatesRoot = () => `${botsRoot()}/.templates`;

function folderOf(name) {
  if (typeof name !== "string" || !name.trim() || name.startsWith(".") || name.includes("/")) throw new Error("Its name can't be used. Rename it.");
  return `${templatesRoot()}/${name}`;
}

async function run(command, options) {
  const result = await exec(command, options);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout;
}

export async function templateNames() {
  if (!(await exists(templatesRoot()))) return [];
  const entries = await readdir(templatesRoot(), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort((first, second) => first.localeCompare(second));
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${settingsFile} is not valid JSON`);
  }
}

export function readSettings(text) {
  const settings = parsed(text);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error(`${settingsFile} is not a template`);
  if (typeof settings.agent !== "string" || !agentPattern.test(settings.agent)) throw new Error(`${settingsFile} has no valid agent`);
  const wrongText = textFields.find((field) => typeof (settings[field] ?? "") !== "string");
  if (wrongText) throw new Error(`${settingsFile} has an invalid ${wrongText}`);
  const longText = textFields.find((field) => (settings[field] ?? "").length > longestField);
  if (longText) throw new Error(`The ${longText} is longer than ${longestField} characters`);
  const wrongLook = Object.keys(lookChoices).find((part) => (settings[part] ?? null) !== null && !lookChoices[part].some((option) => option.id === settings[part]));
  if (wrongLook) throw new Error(`${settingsFile} has an invalid ${wrongLook}`);
  return {
    agent: settings.agent,
    choice: { model: settings.model ?? "", effort: settings.effort ?? "", label: settings.label ?? "" },
    profile: Object.fromEntries(["role", "description", ...Object.keys(lookChoices)].map((field) => [field, settings[field] ?? null])),
  };
}

export async function readTemplate(name) {
  if (folderName(name) !== name) throw new Error("Its name can't be used. Rename it.");
  const folder = folderOf(name);
  const files = (await run("find", [folder, "-maxdepth", "1", "-type", "f"])).split("\n");
  const missing = [instructionsFile, settingsFile].find((file) => !files.includes(`${folder}/${file}`));
  if (missing) throw new Error(`${missing} is missing`);
  const [instructions, settings] = await Promise.all([readTextFile(`${folder}/${instructionsFile}`), readTextFile(`${folder}/${settingsFile}`)]);
  return { instructions, ...readSettings(settings) };
}

export async function readSource(name) {
  const bot = readBot(name);
  const { role = null, description = null, ...profile } = readProfile(name);
  return {
    instructions: (await readTextFile(`${bot.folder}/${instructionsFile}`)) ?? "",
    agent: bot.agent,
    choice: readChoice(name, bot.agent),
    profile: { role, description, ...lookOf(name, profile) },
  };
}

async function refuseTaken(name) {
  if (await exists(folderOf(name))) throw new Error(`There is already a template named ${name}`);
}

export async function saveTemplate(name, { instructions, agent, choice, profile }) {
  const folder = folderOf(name);
  const settings = `${JSON.stringify({ ...profile, agent, ...choice }, null, 2)}\n`;
  readSettings(settings);
  await refuseTaken(name);
  await run("mkdir", ["-p", templatesRoot()]);
  await run("mkdir", [folder]);
  try {
    await writeTextFile(`${folder}/${instructionsFile}`, instructions, null);
    await writeTextFile(`${folder}/${settingsFile}`, settings, null);
  } catch (error) {
    await run("rm", ["-r", folder]);
    throw error;
  }
}

export async function renameTemplate(name, next) {
  await refuseTaken(next);
  await run("mv", [folderOf(name), folderOf(next)]);
}

export const deleteTemplate = async (name) => run("rm", ["-r", folderOf(name)]);
