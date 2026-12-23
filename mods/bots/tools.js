import { home } from "herdr";
import { cleaned } from "./requests.js";
import { readToolFiles } from "./tool-files.js";

const deepest = 50;
const managed = "Library/Application Support/ClaudeCode";
const file = (id, base, path) => ["file", id, base, path];
const skills = (id, base, path, depth = 1) => ["skills", id, base, path, depth];

const claudeFiles = [
  file("state", "home", ".claude.json"),
  file("user", "home", ".claude/settings.json"),
  file("folder", "bot", ".claude/settings.json"),
  file("local", "bot", ".claude/settings.local.json"),
  file("root", "root", ".claude/settings.local.json"),
  file("shared", "bot", ".mcp.json"),
];

const sources = {
  claude: [
    ...claudeFiles,
    file("shared-above", "repository", ".mcp.json"),
    file("installed", "home", ".claude/plugins/installed_plugins.json"),
    file("managed", "system", `${managed}/managed-mcp.json`),
    file("managed", "system", `${managed}/managed-settings.json`),
    skills("user", "home", ".claude/skills"),
    skills("account", "home", ".claude/skills/synced", 4),
    skills("folder", "bot", ".claude/skills"),
    skills("above", "repository", ".claude/skills"),
  ],
  devin: [
    ...claudeFiles,
    file("user-local", "home", ".claude/settings.local.json"),
    file("user-servers", "home", ".claude/mcp_servers.json"),
    file("devin-user", "home", ".config/devin/mcp_config.json"),
    file("devin-folder", "bot", ".devin/mcp_config.json"),
    file("devin-local", "bot", ".devin/mcp_config.local.json"),
    file("devin-above", "repository", ".devin/mcp_config.json"),
    file("devin-above", "repository", ".devin/mcp_config.local.json"),
    file("devin-settings-user", "home", ".config/devin/config.json"),
    file("devin-settings-folder", "bot", ".devin/config.json"),
    file("devin-settings-local", "bot", ".devin/config.local.json"),
    skills("devin-user", "home", ".config/devin/skills"),
    skills("devin-user", "home", ".agents/skills"),
    skills("devin-folder", "bot", ".devin/skills"),
    skills("devin-folder", "bot", ".agents/skills"),
    skills("user", "home", ".claude/skills", deepest),
    skills("folder", "bot", ".claude/skills", deepest),
  ],
  droid: [
    file("droid-user", "home", ".factory/mcp.json"),
    file("droid-above", "parents", ".factory/mcp.json"),
    file("droid-folder", "bot", ".factory/mcp.json"),
    skills("droid-above", "repository", ".factory/skills", deepest),
    skills("droid-above", "repository", ".agents/skills", deepest),
    skills("droid-above", "repository", ".agent/skills", deepest),
    file("droid-settings-user", "home", ".factory/settings.json"),
    file("droid-settings-user-local", "home", ".factory/settings.local.json"),
    file("droid-settings-folder", "bot", ".factory/settings.json"),
    file("droid-settings-folder-local", "bot", ".factory/settings.local.json"),
    ...["home", "bot"].flatMap((base) => [".factory/skills", ".agents/skills", ".agent/skills"].map((path) => skills(base === "home" ? "droid-user" : "droid-folder", base, path, deepest))),
  ],
};

const everyBot = "Yours, for every bot";
const ownFolder = "Folder of this bot";
const aboveFolder = "Folder above this bot";
const fromAccount = "Your claude.ai account";

const originOf = {
  state: everyBot, project: "Yours, only for this bot", user: everyBot, folder: ownFolder, shared: ownFolder, "shared-above": aboveFolder, above: aboveFolder, account: fromAccount, local: "Yours, only for this bot",
  "devin-user": everyBot, "devin-folder": ownFolder, "devin-local": ownFolder, "devin-above": aboveFolder, "devin-settings-user": everyBot, "devin-settings-folder": ownFolder, "devin-settings-local": ownFolder,
  "droid-user": everyBot, "droid-above": aboveFolder, "droid-folder": ownFolder,
};

const importedFrom = { project: "Yours, only for this bot", state: everyBot, user: everyBot, "user-local": everyBot, "user-servers": everyBot, folder: ownFolder, local: ownFolder, shared: ownFolder };

const keyOf = (name) => name.normalize("NFC");
const skillKey = (name) => keyOf(name).toLowerCase();
const sameName = "Another one has the same name, and the documentation doesn't say which is used.";
const olderFile = "It is in the file that Devin used before version 3000.3. Newer versions don't read it.";
const onlyForFolder = "The documentation doesn't say if Devin imports the servers that are only for this bot.";
const pluginNote = "It may bring servers and skills that aren't in these lists.";
const nested = "This bot is inside a larger repository or in a Git worktree, so the app can't tell what is on.";
const reservedServers = ["workspace", "claude-in-chrome", "computer-use", "claude preview", "claude browser"];
const reservedSkills = ["synced", "anthropic-skills", "ship", "ship-local", "steward"];
const plainName = /^[\p{L}\p{M}\p{N}._-]+(?: [\p{L}\p{M}\p{N}._-]+)*$/u;
const changes = "An organization, or options given when the agent starts, can change what is on.";

const shortPath = (path) => (path.startsWith(`${home()}/`) ? path.replace(home(), "~") : path);

function helpers(facts) {
  const listed = (kind, name, ids) => facts.fieldsOf(kind).some((entry) => keyOf(entry.name) === keyOf(name) && (!ids || ids.includes(entry.id)));
  const switched = (name, ids) => facts.fieldsOf("switch").filter((entry) => entry.name === name && (!ids || ids.includes(entry.id)));
  const isTrue = (name, ids) => switched(name, ids).some(({ value }) => value === "true");
  const firstOf = (entries, order) => order.map((id) => entries.find((entry) => entry.id === id)).find(Boolean) ?? null;
  return { listed, switched, isTrue, firstOf };
}

const problemsOf = ({ problems }) => [...new Set(problems.map(({ name }) => `Couldn't read ${shortPath(name)}`))];

const hasProblem = ({ problems }, ids) => problems.some(({ id }) => ids.includes(id));

const row = (name, origin, state, note = null) => ({ name: cleaned(name), origin, state, note });

function inOrder(rows) {
  return rows.toSorted((first, second) => first.name.localeCompare(second.name) || first.origin.localeCompare(second.origin));
}

const others = (entries, entry) => entries.filter((other) => other !== entry && skillKey(other.name) === skillKey(entry.name));

const claudeOrder = { project: [], shared: ["project"], "shared-above": ["project"], state: ["project", "shared", "shared-above"], user: [], folder: ["user"], above: ["user"] };

function withClaudeOrder(entries, stateOf) {
  return entries.map((entry) => {
    const above = claudeOrder[entry.id].map((id) => others(entries, entry).find((other) => other.id === id)).find(Boolean);
    const state = stateOf(entry);
    if (!above || state === "Off") return row(entry.name, originOf[entry.id], state);
    if (["On", "Only you"].includes(stateOf(above))) return row(entry.name, originOf[entry.id], "Not used", usesOther(originOf[above.id]));
    if (stateOf(above) === "Unknown") return row(entry.name, originOf[entry.id], "Unknown", `Another one with the same name comes first when it is on: ${originOf[above.id].toLowerCase()}.`);
    return row(entry.name, originOf[entry.id], "Unknown", sameName);
  });
}

const usesOther = (origin) => `The one with the same name is used instead: ${origin.toLowerCase()}.`;

const settingsOrder = ["root", "local", "folder", "user"];
const settings = [...settingsOrder, "managed"];

function claudeState(facts) {
  const { listed, switched, isTrue, firstOf } = helpers(facts);
  const isManaged = facts.found.includes("managed") || hasProblem(facts, ["managed"]);
  const isUnsure = facts.isNested || isManaged || hasProblem(facts, ["state", ...settingsOrder]);
  const sure = (state) => (state !== "Off" && isUnsure ? "Unknown" : state);
  const offUnlessManaged = isManaged ? "Unknown" : "Off";
  const isTrusted = isTrue("hasTrustDialogAccepted", ["project"]);
  const approving = isTrusted ? settingsOrder : ["user"];
  const mayApprove = !isTrusted && isTrue("hasTrustDialogAccepted", ["parent"]);
  const hasRules = facts.fieldsOf("rules").some(({ id }) => settings.includes(id));
  const approvesAll = firstOf(switched("enableAllProjectMcpServers"), approving)?.value === "true";

  const server = ({ id, name, value }) => {
    if (listed("disabledMcpServers", name, ["project"]) || (id === "shared" && listed("disabledMcpjsonServers", name, settings)) || listed("denied", name, settings)) return "Off";
    if (!["on", "other"].includes(value) || reservedServers.includes(name.toLowerCase()) || hasRules || id === "shared-above" || (id === "state" && hasProblem(facts, ["shared"]))) return "Unknown";
    const mayBeApproved = mayApprove && (isTrue("enableAllProjectMcpServers", ["local"]) || listed("enabledMcpjsonServers", name, ["local"]));
    if (id === "shared" && !approvesAll && !listed("enabledMcpjsonServers", name, approving)) return mayBeApproved ? "Unknown" : sure("Not approved");
    return sure("On");
  };

  const skill = ({ id, name, declared, flags }) => {
    const overrideOf = (wanted) => firstOf(facts.fieldsOf("override").filter((entry) => skillKey(entry.name) === skillKey(wanted)), settingsOrder)?.value;
    const override = overrideOf(name);
    if (declared && skillKey(declared) !== skillKey(name) && (override || overrideOf(declared))) return "Unknown";
    if (id === "account" && switched("syncClaudeAiSkills", ["root", "local", "user"]).some(({ value }) => value === "false")) return "Off";
    if (override === "off") return offUnlessManaged;
    if (id === "account" || flags.includes("unread") || reservedSkills.includes(skillKey(name)) || !plainName.test(name)) return "Unknown";
    return sure(override === "user-invocable-only" || ["manual", "manual-word"].some((flag) => flags.includes(flag)) ? "Only you" : "On");
  };

  const plugin = (name) => {
    const entry = firstOf(facts.fieldsOf("plugin").filter((candidate) => candidate.name === name), settingsOrder);
    const installed = facts.fieldsOf("installed").find((candidate) => candidate.name === name);
    const inFolder = facts.pluginFolders.find((candidate) => candidate.name === name);
    if (inFolder && !entry) return row(name, originOf[inFolder.id], "Unknown", pluginNote);
    const origin = name.endsWith("@synced") ? fromAccount : originOf[entry?.id ?? "user"];
    if (entry?.value !== "true") return row(name, origin, isUnsure && !entry ? "Unknown" : offUnlessManaged, pluginNote);
    if (!installed && !hasProblem(facts, ["installed"])) return row(name, origin, name.includes("@synced") || name.includes("@skills-dir") ? "Unknown" : "Not installed", pluginNote);
    return row(name, origin, installed?.value && (entry.id !== "folder" || isTrusted) ? sure("On") : "Unknown", pluginNote);
  };

  return { server, skill, plugin };
}

function claudeConnectors(facts) {
  const { isTrue } = helpers(facts);
  if (isTrue("disableClaudeAiConnectors", settings)) return { rows: [], notes: ["The connectors of your claude.ai account are off for this bot."] };
  const off = [...facts.fieldsOf("disabledMcpServers").filter(({ id }) => id === "project"), ...facts.fieldsOf("denied").filter(({ id }) => settings.includes(id))];
  const names = [...new Set(off.map(({ name }) => name).filter((name) => name.startsWith("claude.ai ")))];
  const rows = names.map((name) => row(name.slice("claude.ai ".length), fromAccount, "Off"));
  return { rows, notes: [`Not available: the files don't tell which ${rows.length ? "other " : ""}connectors your claude.ai account has.`] };
}

function claudeTools(facts) {
  const { server, skill, plugin } = claudeState(facts);
  const servers = facts.fieldsOf("server").filter(({ id }) => ["project", "shared", "shared-above", "state"].includes(id));
  const pluginNames = [...new Set([...facts.fieldsOf("installed"), ...facts.fieldsOf("plugin"), ...facts.pluginFolders].map(({ name }) => name))];
  const ordered = facts.skills.filter(({ id }) => id !== "account");
  const account = facts.skills.filter(({ id }) => id === "account").map((entry) => row(entry.name, fromAccount, skill(entry)));
  return {
    servers: { rows: withClaudeOrder(servers, server), notes: [] },
    skills: { rows: [...withClaudeOrder(ordered, skill), ...account], notes: ["The skills that come with Claude Code aren't listed."] },
    plugins: { rows: pluginNames.map(plugin), notes: ["Plugins that come from your claude.ai account may not be listed."] },
    connectors: claudeConnectors(facts),
    notes: facts.isNested ? [nested, ...(facts.isMainMissing ? ["The main folder of this Git worktree wasn't found, so its settings weren't read."] : [])] : [],
  };
}

function importsClaude(facts) {
  const { switched, firstOf } = helpers(facts);
  return firstOf(switched("importsClaude"), ["devin-settings-user", "devin-settings-folder", "devin-settings-local"])?.value !== "false";
}

function devinServers(facts, imports, isUnsure) {
  const { listed } = helpers(facts);
  const order = ["devin-local", "devin-folder", "devin-user"];
  const servers = facts.fieldsOf("server");
  const older = servers.filter(({ id }) => id.startsWith("devin-settings-"));
  const own = servers.filter((entry) => entry.id.startsWith("devin-") && !older.includes(entry));
  const imported = imports ? servers.filter(({ id }) => importedFrom[id]) : [];
  const stateOf = (entry, deciding) => {
    const isWritten = ["on", "off"].includes(entry.value) || (entry.value === "untyped" && entry.id.startsWith("devin-"));
    if (!isWritten || hasProblem(facts, deciding)) return "Unknown";
    if (entry.value === "off") return "Off";
    return isUnsure ? "Unknown" : "On";
  };
  const above = (entry) => order.slice(0, Math.max(0, order.indexOf(entry.id)));
  const rows = own.map((entry) => {
    const winner = above(entry).map((id) => own.find((other) => other.id === id && keyOf(other.name) === keyOf(entry.name))).find(Boolean);
    return winner ? row(entry.name, originOf[entry.id], "Not used", usesOther(originOf[winner.id])) : row(entry.name, originOf[entry.id], stateOf(entry, above(entry)));
  });
  const importedRows = imported.map((entry) => {
    const origin = `Imported from Claude Code: ${importedFrom[entry.id].toLowerCase()}`;
    if (entry.id === "project") return row(entry.name, origin, "Unknown", onlyForFolder);
    if (others([...own, ...imported], entry).length) return row(entry.name, origin, "Unknown", sameName);
    const isOffInClaude = listed("disabledMcpServers", entry.name, ["project"]) || listed("disabledMcpjsonServers", entry.name) || listed("denied", entry.name);
    return isOffInClaude ? row(entry.name, origin, "Unknown", "It is off in Claude Code. The documentation doesn't say if Devin follows that.") : row(entry.name, origin, stateOf(entry, [...order, ...Object.keys(importedFrom)]));
  });
  return [...rows, ...older.map((entry) => row(entry.name, originOf[entry.id], "Unknown", olderFile)), ...importedRows];
}

function devinTools(facts) {
  const imports = importsClaude(facts);
  const settings = ["devin-settings-user", "devin-settings-folder", "devin-settings-local"];
  const isUnsure = facts.isNested || hasProblem(facts, settings);
  const found = facts.skills.filter(({ id }) => imports || id.startsWith("devin-")).map(withDeclaredName);
  const skillRows = found.map((entry) => {
    const origin = entry.id.startsWith("devin-") ? originOf[entry.id] : `Imported from Claude Code: ${importedFrom[entry.id].toLowerCase()}`;
    if (others(found, entry).length) return row(entry.name, origin, "Unknown", sameName);
    if (["unread", "word"].some((flag) => entry.flags.includes(flag)) || isUnsure) return row(entry.name, origin, "Unknown");
    return row(entry.name, origin, entry.flags.includes("manual") || entry.flags.includes("untriggered") ? "Only you" : "On");
  });
  const importNote = imports ? [] : ["The import from Claude Code is off."];
  return {
    servers: { rows: devinServers(facts, imports, isUnsure), notes: importNote },
    skills: { rows: skillRows, notes: importNote },
    plugins: { rows: [], notes: ["Not available: Devin's documentation doesn't say where plugins are kept. They may bring servers and skills that aren't in these lists."] },
    connectors: { rows: [], notes: ["Not available: the files don't tell what your Devin account adds."] },
    notes: [
      "Devin also imports from Cursor, Windsurf, Copilot, Codex, Kiro, OpenCode and Zed. The app doesn't read those.",
      ...(facts.isNested ? [nested] : []),
    ],
  };
}

const withDeclaredName = (entry) => ({ ...entry, name: entry.declared ?? entry.name });

function droidServer(facts, entry, servers) {
  const copies = others(servers, entry);
  const isDecided = entry.id === "droid-user" || !hasProblem(facts, ["droid-user"]);
  const stateOf = ({ value }) => (isDecided ? { off: "Off", on: "On" }[value] : null) ?? "Unknown";
  const origin = originOf[entry.id];
  if (!copies.length || entry.id === "droid-user") return row(entry.name, origin, stateOf(entry));
  const own = copies.find(({ id }) => id === "droid-user");
  return own ? row(entry.name, origin, stateOf(own), "Your settings have a copy with this name, and it says if it is on.") : row(entry.name, origin, "Unknown", sameName);
}

function droidPlugins(facts) {
  const { firstOf } = helpers(facts);
  const entries = facts.fieldsOf("plugin");
  return [...new Set(entries.map(({ name }) => name))].map((name) => {
    const ofName = entries.filter((entry) => entry.name === name);
    const folder = firstOf(ofName, ["droid-settings-folder-local", "droid-settings-folder"]);
    const user = firstOf(ofName, ["droid-settings-user-local", "droid-settings-user"]);
    const origin = folder ? ownFolder : everyBot;
    if (folder && user && folder.value !== user.value) return row(name, origin, "Unknown", `Your settings and the folder of this bot say different things. ${pluginNote}`);
    return row(name, origin, (folder ?? user).value === "true" ? "Unknown" : "Off", (folder ?? user).value === "true" ? `It is enabled, but the app can't tell if it is installed. ${pluginNote}` : pluginNote);
  });
}

function droidTools(facts) {
  const { listed } = helpers(facts);
  const isUnsure = facts.isNested || facts.problems.length > 0;
  const sure = (entry) => (["On", "Only you"].includes(entry.state) && isUnsure ? { ...entry, state: "Unknown" } : entry);
  const servers = facts.fieldsOf("server").filter(({ id }) => ["droid-user", "droid-above", "droid-folder"].includes(id));
  const isOff = ({ name, flags }) => flags.includes("disabled") || facts.fieldsOf("disabledSkills").some((entry) => skillKey(entry.name) === skillKey(name)) || listed("disabledSkills", name);
  const found = facts.skills.map(withDeclaredName);
  const skillRows = found.map((entry) => {
    const origin = originOf[entry.id];
    const copies = others(found, entry);
    if (isOff(entry)) return row(entry.name, origin, "Off");
    if (["unread", "unnamed", "word"].some((flag) => entry.flags.includes(flag)) || copies.some(({ id }) => id === entry.id || id === "droid-above") || (entry.id === "droid-above" && copies.length)) return row(entry.name, origin, "Unknown", copies.length ? sameName : null);
    if (entry.id === "droid-user" && copies.length) return row(entry.name, origin, "Not used", usesOther(ownFolder));
    return row(entry.name, origin, entry.flags.includes("manual") ? "Only you" : "On");
  });
  return {
    servers: { rows: servers.map((entry) => droidServer(facts, entry, servers)).map(sure), notes: [] },
    skills: { rows: skillRows.map(sure), notes: ["The skills that come with Droid aren't listed."] },
    plugins: { rows: droidPlugins(facts), notes: [] },
    connectors: { rows: [], notes: ["Not available: the files don't tell which connectors your Factory account has."] },
    notes: facts.isNested ? [nested] : [],
  };
}

const readers = { claude: claudeTools, devin: devinTools, droid: droidTools };

export const canReadTools = (agent) => Object.hasOwn(readers, agent);

export async function readTools({ agent, folder }) {
  const facts = await readToolFiles(folder, sources[agent], agent === "devin" ? [".git", ".jj"] : [".git"]);
  const { notes, ...parts } = readers[agent](facts);
  const plugins = inOrder(parts.plugins.rows).filter(({ state }) => !["Off", "Not installed"].includes(state)).map(({ name }) => name);
  const more = plugins.length ? [`Plugins may add others that aren't in this list: ${plugins.join(", ")}.`] : [];
  const withPlugins = (part) => ({ rows: inOrder(part.rows), notes: [...more, ...part.notes] });
  return {
    parts: [
      { id: "servers", title: "MCP servers", ...withPlugins(parts.servers) },
      { id: "skills", title: "Skills", ...withPlugins(parts.skills) },
      { id: "plugins", title: "Plugins", ...parts.plugins, rows: inOrder(parts.plugins.rows) },
      { id: "connectors", title: "Connectors", ...parts.connectors },
    ],
    problems: problemsOf(facts),
    notes: [...notes, changes],
  };
}
