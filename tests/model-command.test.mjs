import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, openTerminals, prepare, run, showLayout } from "./support/command.mjs";
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { allow, refuse } = await import(base + "permissions.js");
const { saveAgent } = await import(base + "team.js");
const { pauseAll } = await import(base + "pause.js");
const { antigravityModels, claudeModels, devinModels } = await import(base + "models.js");
const { saveModels } = await import(base + "model-lists.js");

const help = "  --effort <level>  Effort level (low, high)\n  --model <model>  Model, such as 'opus' or 'sonnet'\n  -n, --name <name>";
const families = JSON.stringify({ families: [{ slug: "swift", family_label: "Swift", variants: [{ model_uid: "swift-low", label: "Swift Low" }, { model_uid: "swift-high", label: "Swift High" }] }] });
const changes = () => query`select bot, author_kind, author, reason, previous_label, label, model, effort, state from model_changes order by id`;
const as = (caller, args) => {
  openTerminals(caller);
  return run(["model", ...args]);
};
const ask = (...args) => as("planner", ["change", ...args, "--reason", "It spends too much"]);
async function refused(result, message) {
  assert.deepEqual([result.code, result.stdout, result.stderr], [1, "", `${message}\n`]);
  assert.deepEqual(await changes(), []);
}

beforeEach(async () => {
  await prepare();
  await allow("planner", "models");
  await saveModels("claude", claudeModels(help));
  await saveModels("devin", devinModels(families));
});
after(cleanUp);

test("a bot with the permission sees the models of another and asks for a change, which only waits", async () => {
  const listed = await as("planner", ["list", "writer"]);
  assert.equal(listed.stdout, "writer runs on Claude Code. Model: Default.\n\nModels and their levels:\ndefault: default, low, high\nopus: default, low, high\nsonnet: default, low, high\n");
  const asked = await ask("writer", "opus", "high");
  assert.equal(asked.stdout, "The change of writer from Default to Opus High is waiting for the app. The app makes it when writer is free, and restarts it in the same conversation. If writer is off, it uses the new model when it starts.\n");
  assert.deepEqual(await changes(), [{ bot: "writer", author_kind: "bot", author: "planner", reason: "It spends too much", previous_label: "", label: "Opus High", model: "opus", effort: "high", state: "waiting" }]);
  assert.deepEqual(await query`select * from bot_models`, []);
  assert.match((await as("writer", ["list", "writer"])).stdout, /\nWaiting: Opus High\. planner, a bot, asked for it: It spends too much\n/);
});

test("a change is refused with a clear reason, and nothing is written", async () => {
  await saveAgent("reviewer", "droid");
  await refused(await ask("reviewer", "opus"), "reviewer runs on Droid. There, a new model opens another conversation, so only the user can change it. Nothing was changed.");
  await refused(await ask("writer", "gpt"), "Claude Code does not offer the model gpt. Run bots model list writer to see the ones it offers. Nothing was changed.");
  await refused(await ask("writer", "opus", "huge"), "The model opus does not have the level huge. Choose one of these: default, low, high. Nothing was changed.");
  await refused(await ask("nobody", "opus"), "There is no bot named nobody. Nothing was changed.");
  for (const reason of ["", "  \n", "\u00a0\u200b"]) await refused(await as("planner", ["change", "writer", "opus", "--reason", reason]), "Say why, with --reason. The user reads it. Nothing was changed.");
  await refused(await as("planner", ["change", "writer", "opus"]), "Say why, with --reason. The user reads it. Nothing was changed.");
  await refused(await as("planner", ["change", "writer", "opus", "--reason", "x".repeat(501)]), "The reason has more than 500 characters. Nothing was changed.");
  await refused(await as("nobody", ["change", "writer", "opus", "--reason", "x"]), "Only a bot can change a model, from its own terminal, and this one was not recognized. Here you can use list.");
  await query`delete from agent_models`;
  await refused(await ask("writer", "opus"), "The app has not read the models of Claude Code yet. Open Herdr in the bots layout and try again. Nothing was changed.");
});

test("a bot can't replace a change that the user asked for", async () => {
  await query`insert into model_changes (bot, agent, author_kind, reason, model, effort, label, state) values ('writer', 'claude', 'user', 'Undo', 'sonnet', '', 'Sonnet', 'waiting')`;
  const before = await changes();
  for (const model of ["opus", "default"]) {
    const { code, stderr } = await ask("writer", model);
    assert.deepEqual([code, stderr], [1, "The user chose another model for writer, and that change is not finished yet. Nothing was changed.\n"]);
  }
  assert.deepEqual(await changes(), before);
  assert.match((await as("planner", ["list", "writer"])).stdout, /\nWaiting: Sonnet\. The user asked for it: Undo\n/);
});

test("without the permission, not even its own model, and the one of the board is not enough", async () => {
  const message = (name) => `${name} can't change models. Only the user can allow it, in the profile of ${name}. Nothing was changed.`;
  await refused(await as("writer", ["change", "writer", "opus", "--reason", "x"]), message("writer"));
  await refuse("planner", "models");
  await refused(await ask("writer", "opus"), message("planner"));
});

test("removing the permission drops the changes that this bot asked for and still wait", async () => {
  await allow("writer", "models");
  await ask("writer", "opus", "high");
  await as("writer", ["change", "reviewer", "opus", "--reason", "x"]);
  await refuse("planner", "board");
  assert.deepEqual((await changes()).map(({ state }) => state), ["waiting", "waiting"]);
  await refuse("planner", "models");
  assert.deepEqual((await changes()).map(({ state }) => state), ["dropped", "waiting"]);
});

test("in Devin the level is part of the model, so it has to be said", async () => {
  await saveAgent("writer", "devin");
  await refused(await ask("writer", "swift"), "The model swift does not have the level default. Choose one of these: swift-low, swift-high. Nothing was changed.");
  assert.equal((await ask("writer", "swift", "swift-high")).code, 0);
  assert.equal((await changes())[0].label, "Swift High");
});

test("a bot on Antigravity changes its model too, with the level in the model", async () => {
  await saveModels("antigravity", antigravityModels("Fetching available models...\ngemini-4-hydrogen-high\tGemini Hydrogen (High)\ngemini-4-hydrogen-low\tGemini Hydrogen (Low)\n"));
  await saveAgent("writer", "antigravity");
  assert.match((await as("planner", ["list", "writer"])).stdout, /^writer runs on Antigravity\. Model: Default\.\n\nModels and their levels:\ndefault: default\ngemini-4-hydrogen: gemini-4-hydrogen-high, gemini-4-hydrogen-low\n$/);
  await refused(await ask("writer", "gemini-4-hydrogen"), "The model gemini-4-hydrogen does not have the level default. Choose one of these: gemini-4-hydrogen-high, gemini-4-hydrogen-low. Nothing was changed.");
  assert.equal((await ask("writer", "gemini-4-hydrogen", "gemini-4-hydrogen-low")).code, 0);
  assert.deepEqual((await changes()).map(({ label, state }) => [label, state]), [["Gemini Hydrogen Low", "waiting"]]);
});

test("a new request takes the place of the one that waits, and asking for the current model cancels it", async () => {
  await allow("reviewer", "models");
  await ask("writer", "opus", "high");
  const second = await as("reviewer", ["change", "writer", "sonnet", "--reason", "Simple work"]);
  assert.match(second.stdout, / It takes the place of the change to Opus High, which planner asked for\. /);
  assert.deepEqual((await changes()).map(({ author, state }) => [author, state]), [["planner", "replaced"], ["reviewer", "waiting"]]);
  assert.equal((await ask("writer", "default")).stdout, "writer already uses Default. It cancels the change to Sonnet, which reviewer asked for.\n");
  assert.equal((await ask("writer", "default")).stdout, "writer already uses Default. Nothing was changed.\n");
  assert.deepEqual((await changes()).map(({ state }) => state), ["replaced", "replaced"]);
});

test("two requests at the same time leave only one waiting", async () => {
  openTerminals("planner");
  const results = await Promise.all(["opus", "sonnet"].map((model) => run(["model", "change", "writer", model, "--reason", "x"])));
  assert.deepEqual(results.map(({ code }) => code), [0, 0]);
  assert.deepEqual((await changes()).map(({ state }) => state), ["replaced", "waiting"]);
});

test("what a bot writes is only text", async () => {
  const reason = "it's '); drop table bots; -- $(touch /tmp/x) \"ação\"";
  assert.equal((await as("planner", ["change", "writer", "opus", "--reason", reason])).code, 0);
  assert.equal((await changes())[0].reason, reason);
  assert.equal((await as("planner", ["change", "writer", "o'; drop table bots; --", "--reason", "x"])).code, 1);
  assert.equal((await changes()).length, 1);
});

test("the command says when everything is paused and when Herdr shows another layout", async () => {
  await pauseAll();
  showLayout("main");
  assert.match((await ask("writer", "opus")).stdout, / Everything is paused now, so it waits until the user continues\. Herdr is in another layout now\. The app makes the change only when the user opens the bots layout\.\n$/);
});

test("the help and a wrong command name the right group", async () => {
  assert.match((await run(["model"])).stdout, /^bots model list BOT\n/);
  assert.match((await run(["help"])).stdout, /^bots board list[^]*\nbots model list BOT\n/);
  const wrong = await run(["model", "undo"]);
  assert.deepEqual([wrong.code, wrong.stderr], [2, "undo is not a command of bots model.\nRun bots model help to see the commands.\n"]);
});
