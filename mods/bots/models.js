import { exec, home, readTextFile } from "herdr";

const mostLevels = 20;

const levelNames = { xhigh: "XHigh" };

const levelLabel = (level) => levelNames[level] ?? level.charAt(0).toUpperCase() + level.slice(1);

const withDefault = (label, levels) => [{ id: "", label: "Default", name: label }, ...levels.map((level) => ({ id: level, label: levelLabel(level), name: `${label} ${levelLabel(level)}` }))];

export const unchanged = { id: "", label: "Default", levels: [{ id: "", label: "Default", name: "" }] };

const helpFor = (help, option) => help.match(new RegExp(`--${option} <[\\s\\S]*?(?=\\n\\s+-)`))?.[0] ?? "";

export function claudeModels(help) {
  const aliases = [...helpFor(help, "model").matchAll(/'([a-z0-9.-]+)'/g)].map((match) => match[1]);
  const levels = helpFor(help, "effort").match(/\(([^)]+)\)/)?.[1].split(/,\s*/) ?? [];
  const thinkingOnly = levels.map((level) => ({ id: level, label: levelLabel(level), name: `${levelLabel(level)} thinking` }));
  return [
    { ...unchanged, levels: [...unchanged.levels, ...thinkingOnly] },
    ...aliases.map((alias) => ({ id: alias, label: levelLabel(alias), levels: withDefault(levelLabel(alias), levels) })),
  ];
}

export function devinModels(text) {
  const families = JSON.parse(text).families.map((family) => ({
    id: family.slug,
    label: family.family_label,
    levels: family.variants.slice(0, mostLevels).map(({ model_uid: id, label }) => ({ id, label: label.replace(family.family_label, "").trim() || label, name: label })),
  }));
  return [unchanged, ...families];
}

export function droidModels(help, blocked) {
  const list = help.slice(help.indexOf("Available Models:"), help.indexOf("Model details:"));
  const levels = new Map([...help.matchAll(/^ {2}- (.+?): supports reasoning: \w+; supported: \[(.*?)\]/gm)].map(([, label, supported]) => [label, supported.split(", ")]));
  const models = [...list.matchAll(/^ {2}(\S+) +(\S.*)$/gm)].map(([, id, label]) => ({ id, label: label.replace(" (default)", "").trim() }));
  const allowed = models.filter((model) => !blocked.includes(model.id));
  return [unchanged, ...allowed.map((model) => {
    const supported = levels.get(model.label) ?? [];
    return { ...model, levels: withDefault(model.label, supported.length > 1 ? supported : []) };
  })];
}

export function antigravityModels(text) {
  const rows = [...text.matchAll(/^(\S+)\t(.+?)(?: \((\w+)\))?$/gm)].map(([, id, label, level]) => ({ id, label, level }));
  const families = Map.groupBy(rows, ({ label }) => label);
  return [unchanged, ...[...families].map(([label, found]) => ({
    id: found[0].level ? found[0].id.slice(0, found[0].id.lastIndexOf("-")) : found[0].id,
    label,
    levels: found.slice(0, mostLevels).map(({ id, level }) => ({ id, label: level ?? label, name: [label, level].filter(Boolean).join(" ") })),
  }))];
}

async function output(command, options) {
  const result = await exec(command, options);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout;
}

async function blockedModels() {
  const policy = await readTextFile(`${home()}/.factory/org-managed-settings.cache.json`);
  return JSON.parse(policy ?? "{}").managedSettings?.modelPolicy?.blockedModelIds ?? [];
}

const listings = {
  claude: async (command) => claudeModels(await output(command, ["--help"])),
  devin: async (command) => devinModels(await output(command, ["models", "list", "--format", "json", "--process-model", "in-process"])),
  antigravity: async (command) => antigravityModels(await output(command, ["models"])),
  droid: async (command) => droidModels(await output(command, ["exec", "--help"]), await blockedModels()),
};

export async function listModels(agent) {
  const models = await listings[agent.key](agent.run[0]);
  if (models.length < 2) throw new Error("No models found");
  return models;
}
