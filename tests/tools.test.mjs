import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { ProfileView } = await import(base + "profile.js");
const { readTools } = await import(base + "tools.js");

const secret = "KEY-3f9a";
const folderOf = (name) => `${world.home}/botz/${name}`;

function write(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}
const inHome = (path, value) => write(`${world.home}/${path}`, value);
const inBot = (path, value, name = "eva") => write(`${folderOf(name)}/${path}`, value);
const skill = (path, header = "", name = basename(path)) => write(`${path}/SKILL.md`, `---\nname: ${name}\ndescription: Text\n${header}---\nText`);
const server = (more = {}) => ({ command: "npx", args: ["--token", secret], env: { TOKEN: secret }, ...more });
const site = { type: "http", url: `https://example.com/?key=${secret}`, headers: { Authorization: `Bearer ${secret}` } };
const state = (projects, more = {}) => inHome(".claude.json", { projects, ...more });
const realFolder = (name = "eva") => execFileSync("perl", ["-MCwd=realpath", "-e", "print realpath shift", folderOf(name)], { encoding: "utf8" });

const read = (agent = "claude", name = "eva") => readTools({ agent, folder: folderOf(name) });
async function rowsOf(part, agent, name) {
  const { parts } = await read(agent, name);
  return parts.find(({ id }) => id === part).rows.map((row) => [row.name, row.origin, row.state]);
}
const partOf = async (part, agent) => (await read(agent)).parts.find(({ id }) => id === part);

const every = "Yours, for every bot";
const only = "Yours, only for this bot";
const folder = "Folder of this bot";
const imported = "Imported from Claude Code: ";

beforeEach(() => {
  rmSync(world.home, { recursive: true, force: true });
  ["eva", "bia"].forEach((name) => mkdirSync(folderOf(name), { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": { eva: "claude", bia: "devin" } }, bots: { eva: "idle", bia: "idle" }, hc: [], notified: [], onHc: null, props: { botsRoot: "~/botz" } });
});
after(() => rmSync(world.home, { recursive: true, force: true }));

test("Claude Code: the servers match the files, with what is off in the folder of the bot", async () => {
  state({ [realFolder()]: { mcpServers: { own: server() }, disabledMcpServers: ["mail"], hasTrustDialogAccepted: true }, "/other": { mcpServers: { foreign: server() } } }, { mcpServers: { mail: server(), web: site } });
  inBot(".mcp.json", { mcpServers: { approved: server(), refused: server(), waiting: server() } });
  inBot(".claude/settings.local.json", { enabledMcpjsonServers: ["approved", "refused"], disabledMcpjsonServers: ["refused"] });
  assert.deepEqual(await rowsOf("servers"), [
    ["approved", folder, "On"], ["mail", every, "Off"], ["own", only, "On"], ["refused", folder, "Off"], ["waiting", folder, "Not approved"], ["web", every, "On"],
  ]);
});

test("Claude Code: an approval in the folder counts only when the folder is trusted, and yours always does", async () => {
  inBot(".mcp.json", { mcpServers: { one: server(), two: server() } });
  inBot(".claude/settings.json", { enableAllProjectMcpServers: true });
  inHome(".claude/settings.json", { enabledMcpjsonServers: ["two"] });
  state({ [realFolder()]: {} });
  assert.deepEqual((await rowsOf("servers")).map(([, , value]) => value), ["Not approved", "On"]);
  state({ [realFolder()]: { hasTrustDialogAccepted: true } });
  assert.deepEqual((await rowsOf("servers")).map(([, , value]) => value), ["On", "On"]);
  inBot(".claude/settings.local.json", { enableAllProjectMcpServers: false });
  assert.deepEqual((await rowsOf("servers")).map(([, , value]) => value), ["Not approved", "On"]);
});

test("Claude Code: with the same name in two places, both appear and the one that is used is told", async () => {
  state({ [realFolder()]: { mcpServers: { mail: server() } } }, { mcpServers: { mail: server(), web: site } });
  inBot(".mcp.json", { mcpServers: { web: site } });
  const { rows } = await partOf("servers");
  assert.deepEqual(rows.map(({ name, origin, state: value }) => [name, origin, value]), [["mail", every, "Not used"], ["mail", only, "On"], ["web", folder, "Not approved"], ["web", every, "Unknown"]]);
  assert.match(rows[0].note, /used instead: yours, only for this bot/);
  assert.match(rows[3].note, /doesn't say which/);
});

for (const [title, name] of [["an accent and a space", "ação nova"], ["another form of the accent", "ação nova".normalize("NFD")]]) {
  test(`Claude Code: the path of the bot is found with ${title}`, async () => {
    mkdirSync(folderOf(name));
    for (const form of ["NFC", "NFD"]) {
      state({ [realFolder(name).normalize(form)]: { mcpServers: { own: server() } } });
      assert.deepEqual(await rowsOf("servers", "claude", name), [["own", only, "On"]], form);
    }
  });
}

test("Claude Code: the path of a bot that is a link is the real one", async () => {
  mkdirSync(`${world.home}/other/real`, { recursive: true });
  symlinkSync(`${world.home}/other/real`, folderOf("linked"));
  state({ [realFolder("linked")]: { mcpServers: { own: server() } }, [folderOf("linked")]: { mcpServers: { wrong: server() } } });
  assert.deepEqual(await rowsOf("servers", "claude", "linked"), [["own", only, "On"]]);
});

test("Claude Code: skills come from you, the folder and the account, with what is off", async () => {
  ["both", "mine", "manual", "hidden"].forEach((name) => skill(`${world.home}/.claude/skills/${name}`, name === "manual" ? "disable-model-invocation: true\n" : ""));
  ["both", "local", "typed"].forEach((name) => skill(`${folderOf("eva")}/.claude/skills/${name}`));
  skill(`${world.home}/.claude/skills/synced/some/pdf`);
  inHome(".claude/settings.json", { skillOverrides: { local: "off" } });
  inBot(".claude/settings.json", { skillOverrides: { local: "on", hidden: "on" } });
  inBot(".claude/settings.local.json", { skillOverrides: { hidden: "off", typed: "user-invocable-only" } });
  assert.deepEqual(await rowsOf("skills"), [
    ["both", folder, "Not used"], ["both", every, "On"], ["hidden", every, "Off"], ["local", folder, "On"], ["manual", every, "Only you"], ["mine", every, "On"], ["pdf", "Your claude.ai account", "Unknown"], ["typed", folder, "Only you"],
  ]);
});

test("Claude Code: plugins tell where they are on, and say that they may bring more, also in the other lists", async () => {
  const install = (scope) => [{ scope, installPath: "/x", version: "1" }];
  inHome(".claude/plugins/installed_plugins.json", { version: 2, plugins: { "on@team": install("user"), "off@team": install("user"), "unset@team": install("user"), "elsewhere@team": install("project"), "shared@team": install("user") } });
  inHome(".claude/settings.json", { enabledPlugins: { "on@team": true, "off@team": true, "elsewhere@team": true, "gone@team": true } });
  inBot(".claude/settings.json", { enabledPlugins: { "shared@team": true } });
  inBot(".claude/settings.local.json", { enabledPlugins: { "off@team": false } });
  assert.deepEqual(await rowsOf("plugins"), [
    ["elsewhere@team", every, "Unknown"], ["gone@team", every, "Not installed"], ["off@team", only, "Off"], ["on@team", every, "On"], ["shared@team", folder, "Unknown"], ["unset@team", every, "Off"],
  ]);
  const { parts } = await read();
  assert.ok(parts[2].rows.every(({ note }) => /may bring servers and skills that aren't in these lists/.test(note)));
  assert.deepEqual(parts.slice(0, 2).map(({ notes }) => notes[0]), Array(2).fill("Plugins may add others that aren't in this list: elsewhere@team, on@team, shared@team."));
});

test("Claude Code: the connectors of the account are off, some off or not available", async () => {
  const off = ["The connectors of your claude.ai account are off for this bot."];
  const unknown = /^Not available: the files don't tell which connectors/;
  assert.match((await partOf("connectors")).notes[0], unknown);
  for (const place of [(value) => inBot(".claude/settings.json", value), (value) => inBot(".claude/settings.local.json", value), (value) => inHome(".claude/settings.json", value)]) {
    place({ disableClaudeAiConnectors: false });
    assert.match((await partOf("connectors")).notes[0], unknown);
    place({ disableClaudeAiConnectors: true });
    assert.deepEqual((await partOf("connectors")).notes, off);
    place({});
  }
  inBot(".claude/settings.json", { disableClaudeAiConnectors: true });
  inHome(".claude/settings.json", { disableClaudeAiConnectors: false });
  assert.deepEqual((await partOf("connectors")).notes, off);
  inBot(".claude/settings.json", {});
  state({ [realFolder()]: { disableClaudeAiConnectors: true } }, { disableClaudeAiConnectors: true });
  assert.match((await partOf("connectors")).notes[0], unknown);
  state({ [realFolder()]: { disabledMcpServers: ["claude.ai Slack"] } });
  const { rows, notes } = await partOf("connectors");
  assert.deepEqual([rows.map(({ name, state: value }) => [name, value]), notes[0]], [[["Slack", "Off"]], "Not available: the files don't tell which other connectors your claude.ai account has."]);
});

test("Claude Code: inside a larger repository nothing is told to be on, and the skills above are listed", async () => {
  mkdirSync(`${world.home}/botz/.git`);
  state({}, { mcpServers: { mail: server() } });
  skill(`${world.home}/botz/.claude/skills/team`);
  write(`${world.home}/botz/.claude/settings.local.json`, { skillOverrides: { team: "off" } });
  assert.deepEqual([await rowsOf("servers"), await rowsOf("skills")], [[["mail", every, "Unknown"]], [["team", "Folder above this bot", "Off"]]]);
  assert.match((await read()).notes[0], /larger repository/);
});

test("Devin: each list shows the origin, what is off and what is imported", async () => {
  inHome(".config/devin/mcp_config.json", `{ // yours\n "mcpServers": ${JSON.stringify({ both: server(), mine: site, off: server({ disabled: true }) })} }`);
  inBot(".devin/mcp_config.json", { mcpServers: { both: server(), team: server() } });
  inBot(".devin/mcp_config.local.json", { mcpServers: { private: server() } });
  state({ [realFolder()]: { disabledMcpServers: ["quiet"] } }, { mcpServers: { from: server(), quiet: server() } });
  inBot(".mcp.json", { mcpServers: { shared: server(), team: server() } });
  assert.deepEqual(await rowsOf("servers", "devin"), [
    ["both", folder, "On"], ["both", every, "Not used"], ["from", `${imported}yours, for every bot`, "On"], ["mine", every, "On"], ["off", every, "Off"], ["private", folder, "On"],
    ["quiet", `${imported}yours, for every bot`, "Unknown"], ["shared", `${imported}folder of this bot`, "On"], ["team", folder, "On"], ["team", `${imported}folder of this bot`, "Unknown"],
  ]);
  skill(`${world.home}/.config/devin/skills/mine`);
  skill(`${folderOf("eva")}/.devin/skills/typed`, "triggers:\n  - user\n");
  skill(`${folderOf("eva")}/.agents/skills/team`, "triggers: [user, model]\n");
  skill(`${world.home}/.claude/skills/from`);
  assert.deepEqual(await rowsOf("skills", "devin"), [["from", `${imported}yours, for every bot`, "On"], ["mine", every, "On"], ["team", folder, "On"], ["typed", folder, "Only you"]]);
  inBot(".devin/config.json", { read_config_from: { claude: false } });
  assert.deepEqual((await rowsOf("skills", "devin")).map(([name]) => name), ["mine", "team", "typed"]);
  assert.ok((await partOf("servers", "devin")).notes.includes("The import from Claude Code is off."));
  inHome(".config/devin/config.json", { read_config_from: { claude: true } });
  assert.equal((await rowsOf("skills", "devin")).length, 4);
  const { parts, notes } = await read("devin");
  assert.deepEqual(parts.slice(2).map((part) => part.notes[0].startsWith("Not available")), [true, true]);
  assert.match(notes[0], /Cursor, Windsurf, Copilot, Codex, Kiro, OpenCode and Zed/);
});

test("Devin: a server in the older file, or only for this folder in Claude Code, has an unknown state", async () => {
  inBot(".devin/config.json", { mcpServers: { old: server() } });
  state({ [realFolder()]: { mcpServers: { near: server() } } });
  const { rows } = await partOf("servers", "devin");
  assert.deepEqual(rows.map(({ name, origin, state: value }) => [name, origin, value]), [["near", `${imported}yours, only for this bot`, "Unknown"], ["old", folder, "Unknown"]]);
  assert.match(rows[0].note, /doesn't say if Devin imports/);
  assert.match(rows[1].note, /before version 3000\.3/);
});

test("Droid: each list shows the origin and what is off", async () => {
  inHome(".factory/mcp.json", { mcpServers: { mine: site, off: server({ disabled: true }), copied: server({ disabled: true }) } });
  write(`${world.home}/botz/.factory/mcp.json`, { mcpServers: { above: server(), twice: server() } });
  inBot(".factory/mcp.json", { mcpServers: { copied: server(), team: server(), twice: server() } });
  assert.deepEqual(await rowsOf("servers", "droid"), [
    ["above", "Folder above this bot", "On"], ["copied", folder, "Off"], ["copied", every, "Off"], ["mine", every, "On"], ["off", every, "Off"], ["team", folder, "On"], ["twice", "Folder above this bot", "Unknown"], ["twice", folder, "Unknown"],
  ]);
  skill(`${world.home}/.factory/skills/both`);
  skill(`${folderOf("eva")}/.factory/skills/both`);
  skill(`${folderOf("eva")}/.agent/skills/group/deep`);
  skill(`${folderOf("eva")}/.agents/skills/closed`, "enabled: false\n");
  skill(`${world.home}/.agents/skills/Listed`);
  inBot(".factory/settings.json", { disabledSkills: ["listed"], enabledPlugins: { "team@x": true, "mixed@x": false, "near@x": true } });
  inBot(".factory/settings.local.json", { enabledPlugins: { "near@x": false } });
  inHome(".factory/settings.json", { enabledPlugins: { "mixed@x": true, "off@x": true } });
  inHome(".factory/settings.local.json", { enabledPlugins: { "off@x": false } });
  assert.deepEqual(await rowsOf("skills", "droid"), [["both", folder, "On"], ["both", every, "Not used"], ["closed", folder, "Off"], ["deep", folder, "On"], ["Listed", every, "Off"]]);
  assert.deepEqual(await rowsOf("plugins", "droid"), [["mixed@x", folder, "Unknown"], ["near@x", folder, "Off"], ["off@x", every, "Off"], ["team@x", folder, "Unknown"]]);
});

test("a server that the agent skips is never told to be on", async () => {
  const servers = { untyped: { url: site.url }, sdk: server({ type: "sdk" }), workspace: server(), "Claude Browser": server(), mixed: { type: "http", command: secret }, good: server({ type: "stdio" }), live: { ...site, type: "ws" } };
  const statesOf = async (agent) => Object.fromEntries((await rowsOf("servers", agent)).map(([name, , value]) => [name, value]));
  state({}, { mcpServers: servers });
  const others = { untyped: "Unknown", sdk: "Unknown", mixed: "Unknown", good: "On", live: "On" };
  assert.deepEqual(await statesOf("claude"), { ...others, workspace: "Unknown", "Claude Browser": "Unknown" });
  inHome(".factory/mcp.json", { mcpServers: servers });
  assert.deepEqual(await statesOf("droid"), { ...others, live: "Unknown", workspace: "On", "Claude Browser": "On" });
  assert.equal((await statesOf("devin")).untyped, "Unknown");
  state({}, {});
  inHome(".config/devin/mcp_config.json", { mcpServers: servers });
  assert.deepEqual([(await statesOf("devin")).untyped, (await statesOf("devin")).live], ["On", "Unknown"]);
});

test("Claude Code: in a Git worktree nothing is told to be on, and the local settings of the main folder count", async () => {
  const main = `${world.home}/main`;
  const git = (...values) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", ...values], { stdio: "ignore" });
  git("init", main);
  git("-C", main, "commit", "--allow-empty", "-m", "first");
  git("-C", main, "worktree", "add", folderOf("tree"));
  write(`${main}/.claude/settings.local.json`, { deniedMcpServers: [{ serverName: "mail" }], skillOverrides: { dep: "off" }, disableClaudeAiConnectors: true });
  state({}, { mcpServers: { mail: server(), web: site } });
  ["dep", "free"].forEach((name) => skill(`${world.home}/.claude/skills/${name}`));
  assert.deepEqual([await rowsOf("servers", "claude", "tree"), await rowsOf("skills", "claude", "tree")], [[["mail", every, "Off"], ["web", every, "Unknown"]], [["dep", every, "Off"], ["free", every, "Unknown"]]]);
  const { parts, notes } = await read("claude", "tree");
  assert.match(parts[3].notes[0], /are off for this bot/);
  assert.match(notes[0], /Git worktree/);
});

test("Claude Code: a skill that says yes, on or 1 is only yours, and a reserved or odd name is unknown", async () => {
  ["yes", "On", "1", "true"].forEach((value) => skill(`${folderOf("eva")}/.claude/skills/manual-${value}`, `disable-model-invocation: ${value}\n`));
  ["synced", "anthropic-skills", "ship", "a<b", "a  b", "end "].forEach((name) => skill(`${folderOf("eva")}/.claude/skills/${name}`));
  const states = Object.fromEntries((await rowsOf("skills")).map(([name, , value]) => [name, value]));
  assert.deepEqual(states, { "manual-yes": "Only you", "manual-On": "Only you", "manual-1": "Only you", "manual-true": "Only you", synced: "Unknown", "anthropic-skills": "Unknown", ship: "Unknown", "a<b": "Unknown", "a  b": "Unknown", end: "Unknown" });
  skill(`${folderOf("eva")}/.factory/skills/word`, "enabled: no\n");
  skill(`${folderOf("eva")}/.factory/skills/closed`, "enabled: false\n");
  assert.deepEqual(await rowsOf("skills", "droid"), [["closed", folder, "Off"], ["word", folder, "Unknown"]]);
});

test("a skill folder that is a plugin, and a plugin with a scope, are listed and noted with the servers", async () => {
  write(`${folderOf("eva")}/.claude/skills/kit/.claude-plugin/plugin.json`, { name: "kit" });
  assert.deepEqual(await rowsOf("plugins"), [["kit@skills-dir", folder, "Unknown"]]);
  assert.match((await partOf("servers")).notes[0], /kit@skills-dir/);
  inBot(".claude/settings.json", { enabledPlugins: { "kit@skills-dir": false } });
  assert.deepEqual((await rowsOf("plugins")).map(([, , value]) => value), ["Off"]);
  inBot(".factory/settings.json", { enabledPlugins: { "@scope/plug@market": true } });
  assert.deepEqual(await rowsOf("plugins", "droid"), [["@scope/plug@market", folder, "Unknown"]]);
  assert.match((await partOf("servers", "droid")).notes[0], /@scope\/plug@market/);
});

test("Claude Code: in a worktree of a repository without a main folder in the usual place nothing is told to be on, and that is said", async () => {
  const git = (...values) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", ...values], { stdio: "ignore" });
  const main = `${world.home}/main`;
  git("init", `--separate-git-dir=${world.home}/data`, main);
  git("-C", main, "commit", "--allow-empty", "-m", "first");
  git("-C", main, "worktree", "add", folderOf("tree"));
  state({}, { mcpServers: { mail: server() } });
  assert.deepEqual(await rowsOf("servers", "claude", "tree"), [["mail", every, "Unknown"]]);
  assert.match((await read("claude", "tree")).notes[1], /main folder of this Git worktree wasn't found/);
});

test("Claude Code: a home folder that is a repository doesn't give its local settings to the bot", async () => {
  mkdirSync(`${world.home}/.git`);
  inHome(".claude/settings.local.json", { disableClaudeAiConnectors: true });
  assert.match((await partOf("connectors")).notes[0], /^Not available/);
});

test("a plugin in a skill folder has the name of its manifest, and an odd one matches no setting", async () => {
  write(`${folderOf("eva")}/.claude/skills/dir/.claude-plugin/plugin.json`, { name: "real" });
  inBot(".claude/settings.json", { enabledPlugins: { "real@skills-dir": false } });
  assert.deepEqual(await rowsOf("plugins"), [["real@skills-dir", folder, "Off"]]);
  for (const content of [{ name: `https://${secret}` }, { name: { key: secret } }, `{"name":"${secret}`]) {
    write(`${folderOf("eva")}/.claude/skills/dir/.claude-plugin/plugin.json`, content);
    inBot(".claude/settings.json", {});
    world.outputs = [];
    assert.deepEqual(await rowsOf("plugins"), [["dir", folder, "Unknown"]]);
    assert.equal(world.outputs.join("").includes(secret), false);
    world.outputs = null;
  }
});

test("Devin: a folder with .jj is a larger repository too, and only for Devin", async () => {
  mkdirSync(`${world.home}/botz/.jj`);
  inHome(".config/devin/mcp_config.json", { mcpServers: { mail: server() } });
  state({}, { mcpServers: { web: site } });
  assert.deepEqual((await rowsOf("servers", "devin")).map(([, , value]) => value), ["Unknown", "Unknown"]);
  assert.deepEqual(await rowsOf("servers"), [["web", every, "On"]]);
});

test("Claude Code: a denied server is off, and a list of allowed ones makes the rest unknown", async () => {
  state({}, { mcpServers: { mail: server(), web: site } });
  inHome(".claude/settings.json", { deniedMcpServers: [{ serverName: "mail" }, { serverName: "claude.ai Slack" }] });
  assert.deepEqual(await rowsOf("servers"), [["mail", every, "Off"], ["web", every, "On"]]);
  assert.deepEqual(await rowsOf("connectors"), [["Slack", "Your claude.ai account", "Off"]]);
  for (const rules of [{ allowedMcpServers: [] }, { deniedMcpServers: [{ serverUrl: `https://${secret}/*` }] }, { deniedMcpServers: [{ serverCommand: [secret] }] }]) {
    inHome(".claude/settings.json", {});
    inBot(".claude/settings.json", rules);
    assert.deepEqual((await rowsOf("servers")).map(([, , value]) => value), ["Unknown", "Unknown"], JSON.stringify(rules));
  }
});

test("Claude Code: a file with a comment is broken, as Claude Code says, and an empty server is unknown", async () => {
  inBot(".claude/settings.json", '{ // off\n "disableClaudeAiConnectors": true, }');
  state({}, { mcpServers: { empty: {} } });
  const { parts, problems } = await read();
  assert.match(parts[3].notes[0], /^Not available/);
  assert.equal(problems.length, 1);
  rmSync(`${folderOf("eva")}/.claude`, { recursive: true });
  assert.deepEqual(await rowsOf("servers"), [["empty", every, "Unknown"]]);
});

test("Claude Code: with only a folder above trusted, your approval in the folder is unknown, and the one of the repository doesn't count", async () => {
  inBot(".mcp.json", { mcpServers: { one: server() } });
  state({ [realFolder().replace(/\/eva$/, "")]: { hasTrustDialogAccepted: true } });
  inBot(".claude/settings.json", { enabledMcpjsonServers: ["one"] });
  assert.deepEqual(await rowsOf("servers"), [["one", folder, "Not approved"]]);
  inBot(".claude/settings.local.json", { enabledMcpjsonServers: ["one"] });
  assert.deepEqual(await rowsOf("servers"), [["one", folder, "Unknown"]]);
});

test("Claude Code: a skill that only you start still comes before the one of the folder, and a skill with another name is unknown when a setting names it", async () => {
  skill(`${world.home}/.claude/skills/dep`, "disable-model-invocation: true\n");
  skill(`${folderOf("eva")}/.claude/skills/dep`);
  skill(`${folderOf("eva")}/.claude/skills/other`, "", "renamed");
  inBot(".claude/settings.json", { skillOverrides: { renamed: "off" } });
  assert.deepEqual(await rowsOf("skills"), [["dep", folder, "Not used"], ["dep", every, "Only you"], ["other", folder, "Unknown"]]);
});

test("Claude Code: in a larger repository only the root and the folder of the bot have local settings, and the root wins", async () => {
  mkdirSync(`${world.home}/botz/.git`);
  mkdirSync(folderOf("group/eva"), { recursive: true });
  skill(`${folderOf("group/eva")}/.claude/skills/dep`);
  write(`${world.home}/botz/group/.claude/settings.local.json`, { disableClaudeAiConnectors: true });
  assert.match((await read("claude", "group/eva")).parts[3].notes[0], /^Not available/);
  write(`${folderOf("group/eva")}/.claude/settings.local.json`, { skillOverrides: { dep: "off" } });
  write(`${world.home}/botz/.claude/settings.local.json`, { skillOverrides: { dep: "on" }, disableClaudeAiConnectors: true });
  assert.deepEqual(await rowsOf("skills", "claude", "group/eva"), [["dep", folder, "Unknown"]]);
  assert.match((await read("claude", "group/eva")).parts[3].notes[0], /are off for this bot/);
});

test("Devin and Droid: a broken file that decides makes the servers unknown", async () => {
  inBot(".devin/mcp_config.json", { mcpServers: { team: server(), off: server({ disabled: true }) } });
  inBot(".devin/mcp_config.local.json", '{"mcpServers":{"team"');
  assert.deepEqual((await rowsOf("servers", "devin")).map(([, , value]) => value), ["Unknown", "Unknown"]);
  inBot(".factory/mcp.json", { mcpServers: { team: server(), off: server({ disabled: true }) } });
  inHome(".factory/mcp.json", '{"mcpServers":{"team"');
  assert.deepEqual((await rowsOf("servers", "droid")).map(([, , value]) => value), ["Unknown", "Unknown"]);
});

test("Droid: a broken settings file makes what was on unknown", async () => {
  inBot(".factory/mcp.json", { mcpServers: { team: server(), off: server({ disabled: true }) } });
  skill(`${folderOf("eva")}/.factory/skills/dep`);
  inHome(".factory/settings.json", '{"disabledSkills":["dep"');
  assert.deepEqual([await rowsOf("servers", "droid"), await rowsOf("skills", "droid")], [[["off", folder, "Off"], ["team", folder, "Unknown"]], [["dep", folder, "Unknown"]]]);
});

test("Droid: a skill is known by its own name, found at any depth, and one without a name is unknown", async () => {
  skill(`${folderOf("eva")}/.factory/skills/deploy`, "", "deploy-production");
  skill(`${folderOf("eva")}/.agents/skills/a/b/c/d/e`);
  skill(`${folderOf("eva")}/.factory/skills/spaced`, "", "My Skill");
  write(`${folderOf("eva")}/.factory/skills/bare/SKILL.md`, "Text");
  symlinkSync(`${folderOf("eva")}/.agents/skills`, `${folderOf("eva")}/.agents/skills/loop`);
  inBot(".factory/settings.json", { disabledSkills: ["deploy-production"] });
  assert.deepEqual(await rowsOf("skills", "droid"), [["bare", folder, "Unknown"], ["deploy-production", folder, "Off"], ["e", folder, "On"], ["spaced", folder, "Unknown"]]);
});

test("Droid: inside a larger repository nothing is told to be on", async () => {
  mkdirSync(`${world.home}/botz/.git`);
  inHome(".factory/mcp.json", { mcpServers: { mail: server() } });
  skill(`${folderOf("eva")}/.factory/skills/dep`);
  skill(`${world.home}/botz/.factory/skills/team`);
  assert.deepEqual([await rowsOf("servers", "droid"), await rowsOf("skills", "droid")], [[["mail", every, "Unknown"]], [["dep", folder, "Unknown"], ["team", "Folder above this bot", "Unknown"]]]);
  assert.match((await read("droid")).notes[0], /larger repository/);
});

test("a plugin with an address in the place of its name isn't shown", async () => {
  const addresses = [`u:${secret}@host`, `https://u:${secret}@host`, `${secret}@github.com/org/repo`, `x.example.com/${secret}@m`, `@${secret}@github.com/x@m`, `@a/${secret}/b@m`];
  inHome(".claude/settings.json", { enabledPlugins: Object.fromEntries(addresses.map((address) => [address, true])) });
  inHome(".factory/settings.json", { enabledPlugins: Object.fromEntries(addresses.map((address) => [address, true])) });
  assert.deepEqual(await rowsOf("plugins", "droid"), []);
  inHome(".claude/plugins/installed_plugins.json", { plugins: { [`https://u:${secret}@host`]: [] } });
  assert.deepEqual(await rowsOf("plugins"), []);
});

const pending = [];
const cx = { notify() {}, spawn: (work) => pending.push(work(cx)), timer: { every() {} } };
const settle = async () => {
  while (pending.length) await pending.shift();
};
const bot = (name, agent) => ({ name, folder: folderOf(name), agent, status: "idle", address: `t-${name}` });
function openProfile() {
  const view = new ProfileView();
  view.init(() => {});
  return { view, draw: (name, agent) => find(view.render(bot(name, agent), true, [], []), "tools") };
}

const misplaced = {
  mcpServers: { plain: secret, listed: [secret], number: 7, good: server(), site },
  enabledMcpjsonServers: [secret, { key: secret }], disabledMcpjsonServers: secret, disabledMcpServers: [secret, "good"], disabledSkills: [secret], skillOverrides: { [secret]: "off", known: secret },
  enabledPlugins: { "a@b": secret }, disableClaudeAiConnectors: secret, enableAllProjectMcpServers: secret, read_config_from: { claude: secret }, env: { KEY: secret }, projects: { "/x": secret },
};
const allFiles = [".claude.json", ".claude/settings.json", ".claude/settings.local.json", ".claude/mcp_servers.json", ".config/devin/mcp_config.json", ".config/devin/config.json", ".factory/mcp.json", ".factory/settings.json"];
const botFiles = [".mcp.json", ".claude/settings.json", ".claude/settings.local.json", ".devin/mcp_config.json", ".devin/mcp_config.local.json", ".factory/mcp.json", ".factory/settings.json"];

for (const [title, content] of [["in every place", JSON.stringify(misplaced)], ["in a file that was cut", JSON.stringify(misplaced).slice(0, -9)], ["in a file that isn't a list of settings", JSON.stringify([secret])], ["as plain text", secret]]) {
  test(`a key ${title} never leaves the files, and nothing in them changes`, async () => {
    allFiles.forEach((path) => inHome(path, content));
    botFiles.forEach((path) => inBot(path, content));
    skill(`${world.home}/.claude/skills/known`, `description: ${secret}\n`);
    await query`select 1`;
    const snapshot = () => readdirSync(world.home, { recursive: true }).filter((path) => !path.includes("bots.db") && statSync(`${world.home}/${path}`).isFile()).sort().map((path) => [path, statSync(`${world.home}/${path}`).mtimeMs, readFileSync(`${world.home}/${path}`, "utf8")]);
    const before = snapshot();
    world.outputs = [];
    world.errors = [];
    const { view, draw } = openProfile();
    for (const agent of ["claude", "devin", "droid"]) {
      world.shared = { "bots.agents": { eva: agent } };
      view.open("eva", cx);
      await settle();
      const shown = texts(draw("eva", agent));
      assert.ok(shown.length > 8, agent);
      assert.equal(JSON.stringify([shown, world.shared, world.notified, view.tools]).includes(secret), false, agent);
    }
    assert.ok(world.outputs.length);
    assert.equal(JSON.stringify([world.outputs, world.errors, world.hc]).includes(secret), false);
    if (existsSync(`${world.home}/botz/bots.db`)) assert.equal(readFileSync(`${world.home}/botz/bots.db`, "latin1").includes(secret), false);
    assert.deepEqual(snapshot(), before);
    world.outputs = null;
    world.errors = null;
  });
}

test("a server that isn't written as one shows its name and an unknown state", async () => {
  state({}, { mcpServers: { plain: secret, listed: [1] } });
  assert.deepEqual(await rowsOf("servers"), [["listed", every, "Unknown"], ["plain", every, "Unknown"]]);
});

test("a file that is cut, too large or closed is told, and the other origins still appear", async () => {
  inBot(".mcp.json", '{"mcpServers":{"a"');
  state({}, { mcpServers: { mail: server() } });
  skill(`${world.home}/.claude/skills/mine`);
  assert.deepEqual([(await read()).problems, await rowsOf("servers")], [[`Couldn't read ${realFolder()}/.mcp.json`.replace(world.home, "~")], [["mail", every, "Unknown"]]]);
  for (const spoil of [(path) => truncateSync(path, 21 * 1024 * 1024), (path) => chmodSync(path, 0o000), (path) => { rmSync(path); mkdirSync(path); }]) {
    inBot(".claude/settings.json", {});
    spoil(`${folderOf("eva")}/.claude/settings.json`);
    const { problems } = await read();
    assert.ok(problems.some((problem) => problem.endsWith("/.claude/settings.json")), String(spoil));
    assert.deepEqual([await rowsOf("servers"), await rowsOf("skills")], [[["mail", every, "Unknown"]], [["mine", every, "Unknown"]]]);
    rmSync(`${folderOf("eva")}/.claude/settings.json`, { recursive: true, force: true });
  }
});

test("without any file, each list says that nothing was found, and no server or agent starts", async () => {
  const { view, draw } = openProfile();
  world.shared["bots.agents"].eva = "claude";
  view.open("eva", cx);
  await settle();
  assert.equal(texts(draw("eva", "claude")).filter((text) => text === "None found").length, 3);
  assert.deepEqual(world.hc, []);
});

test("the lists of a bot never appear in another, whatever the order in which the readings end", async () => {
  state({}, { mcpServers: { "of-claude": server() } });
  inHome(".config/devin/mcp_config.json", { mcpServers: { "of-devin": server() } });
  inHome(".config/devin/config.json", { read_config_from: { claude: false } });
  const { view, draw } = openProfile();
  view.open("eva", cx);
  const [first] = pending.splice(-1);
  view.open("bia", cx);
  assert.equal(texts(draw("bia", "devin")).includes("of-claude"), false);
  await settle();
  await first;
  const shown = texts(draw("bia", "devin"));
  assert.deepEqual([shown.includes("of-devin"), shown.includes("of-claude")], [true, false]);
  view.open("eva", cx);
  view.open("bia", cx);
  view.open("eva", cx);
  assert.ok(texts(draw("eva", "claude")).includes("Reading the files"));
  await settle();
  assert.ok(texts(draw("eva", "claude")).includes("of-claude"));
  assert.ok(texts(draw("eva", "devin")).includes("The agent changed. Press Read again."));
});

test("a slow reading that ends after the next bot was read is dropped", async () => {
  state({}, { mcpServers: { "of-claude": server() } });
  inHome(".config/devin/mcp_config.json", { mcpServers: { "of-devin": server() } });
  inHome(".config/devin/config.json", { read_config_from: { claude: false } });
  const { view, draw } = openProfile();
  let release;
  let arrived;
  const held = new Promise((resolve) => { release = resolve; });
  const stopped = new Promise((resolve) => { arrived = resolve; });
  world.beforeExec = (sql) => {
    if (!sql.includes("json_each") || !sql.includes("mcpServers")) return null;
    world.beforeExec = null;
    arrived();
    return held;
  };
  view.open("eva", cx);
  const slow = pending.splice(0);
  await stopped;
  view.open("bia", cx);
  await settle();
  release();
  await Promise.all(slow);
  const shown = texts(draw("bia", "devin"));
  assert.deepEqual([shown.includes("of-devin"), shown.includes("of-claude")], [true, false]);
});

test("a reading that fails shows only the notice of the app", async () => {
  state({}, {});
  const { view, draw } = openProfile();
  world.beforeExec = (sql) => {
    if (sql.includes("mcpServers")) throw new Error(secret);
  };
  view.open("eva", cx);
  await settle();
  world.beforeExec = null;
  assert.deepEqual(texts(draw("eva", "claude")), ["Tools", "Read again", "Couldn't read the files of this bot"]);
  press(draw("eva", "claude"), "read-tools", cx);
  assert.deepEqual(texts(draw("eva", "claude")), ["Tools", "Read again", "Reading the files"]);
  await settle();
  assert.ok(texts(draw("eva", "claude")).includes("MCP servers"));
  press(draw("eva", "claude"), "read-tools", cx);
  assert.deepEqual(texts(draw("eva", "claude")), ["Tools", "Read again", "Reading the files"]);
  await settle();
});

test("a field with a wrong type is ignored, and a file that isn't an object is told", async () => {
  inHome(".config/devin/config.json", { read_config_from: { claude: "yes" } });
  inBot(".devin/config.json", { read_config_from: { claude: false } });
  assert.ok((await partOf("servers", "devin")).notes.includes("The import from Claude Code is off."));
  inHome(".claude/settings.json", { enabledPlugins: { "odd@team": "yes" } });
  assert.deepEqual(await rowsOf("plugins"), []);
  inHome(".claude/settings.json", [1]);
  assert.ok((await read()).problems.some((problem) => problem.endsWith(".claude/settings.json")));
});

test("the connectors that are off show only that", async () => {
  inBot(".claude/settings.json", { disableClaudeAiConnectors: true });
  const { view, draw } = openProfile();
  view.open("eva", cx);
  await settle();
  assert.deepEqual(texts(find(draw("eva", "claude"), "tools-connectors")), ["Connectors", "The connectors of your claude.ai account are off for this bot."]);
});

test("drawing reads nothing, and Read again reads what changed", async () => {
  const { view, draw } = openProfile();
  view.open("eva", cx);
  await settle();
  world.outputs = [];
  draw("eva", "claude");
  draw("eva", "claude");
  assert.deepEqual([world.outputs, pending], [[], []]);
  world.outputs = null;
  state({}, { mcpServers: { fresh: server() } });
  press(draw("eva", "claude"), "read-tools", cx);
  await settle();
  assert.ok(texts(draw("eva", "claude")).includes("fresh"));
});

test("a long list starts short and grows by parts", async () => {
  Array.from({ length: 60 }, (_, index) => skill(`${world.home}/.claude/skills/skill-${String(index).padStart(2, "0")}`));
  const { view, draw } = openProfile();
  view.open("eva", cx);
  await settle();
  const count = () => texts(draw("eva", "claude")).filter((text) => text.startsWith("skill-")).length;
  const counts = [count()];
  for (let step = 0; step < 3; step += 1) {
    press(draw("eva", "claude"), "more-skills", cx);
    counts.push(count());
  }
  assert.deepEqual([counts, find(draw("eva", "claude"), "more-skills")], [[6, 26, 46, 60], null]);
});

test("an agent that the app doesn't know is told, without reading anything", async () => {
  world.shared["bots.agents"].eva = "other";
  const { view, draw } = openProfile();
  view.open("eva", cx);
  await settle();
  assert.ok(texts(draw("eva", "other")).includes("Not available: the app doesn't know the files of other."));
  assert.equal(view.tools.error, null);
});
