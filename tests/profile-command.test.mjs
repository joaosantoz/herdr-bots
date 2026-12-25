import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, openTerminals, prepare, run } from "./support/command.mjs";
const base = "../mods/bots/";
const { query } = await import(base + "database.js");
const { categoryFrom } = await import(base + "categories.js");
const { allow, refuse } = await import(base + "permissions.js");
const { loadProfiles, readProfile, saveName, saveProfile } = await import(base + "profiles.js");

const as = (caller, ...args) => {
  openTerminals(caller);
  return run(["profile", ...args]);
};
const ask = (...args) => as("planner", "change", ...args);
const saved = async (name) => {
  await loadProfiles();
  const { role = null, category = null } = readProfile(name);
  return [role, category];
};
async function refused(result, message, code = 1) {
  assert.deepEqual([result.code, result.stdout, result.stderr.split("\n")[0]], [code, "", message]);
  assert.deepEqual(await saved("writer"), ["Editor", "Product"]);
}

beforeEach(async () => {
  await prepare();
  await allow("planner", "profiles");
  await saveProfile("writer", { role: "Editor", description: "Writes texts", color: "red", category: "Product" });
});
after(cleanUp);

test("a bot with the permission changes the role and the category, and nothing else of the profile", async () => {
  const both = await ask("writer", "--role", "Author's  aide", "--category", "Texts");
  assert.deepEqual([both.code, both.stdout], [0, "writer was changed. Role: Author's aide, before: Editor. Category: Texts, before: Product.\n"]);
  assert.deepEqual(await saved("writer"), ["Author's aide", "Texts"]);
  assert.deepEqual([readProfile("writer").description, readProfile("writer").color], ["Writes texts", "red"]);
  await ask("writer", "--role", "Poet");
  assert.deepEqual(await saved("writer"), ["Poet", "Texts"]);
  await ask("writer", "--category", "Verses");
  assert.deepEqual(await saved("writer"), ["Poet", "Verses"]);
  await ask("reviewer", "--role", "QA");
  assert.deepEqual(await saved("reviewer"), ["QA", null]);
});

test("an empty text takes the role or the category away", async () => {
  assert.equal((await ask("writer", "--category", "")).stdout, "writer was changed. Category: none, before: Product.\n");
  assert.deepEqual(await saved("writer"), ["Editor", null]);
  await ask("writer", "--role", " \u200b ");
  assert.deepEqual(await saved("writer"), [null, null]);
});

test("without the permission, not even its own, and other permissions are not enough", async () => {
  const message = (name) => `${name} can't change roles and categories. Only the user can allow it, in the profile of ${name}. Nothing was changed.`;
  await refused(await as("writer", "change", "writer", "--role", "Boss", "--category", "Board"), message("writer"));
  await refuse("planner", "profiles");
  for (const permission of ["board", "models", "approval"]) await allow("planner", permission);
  await refused(await ask("writer", "--role", "Boss"), message("planner"));
});

test("a change that can't be made is refused with a reason, and nothing is written", async () => {
  await refused(await ask("nobody", "--role", "x"), "There is no bot named nobody. Nothing was changed.");
  await refused(await ask("writer", "--role", "x".repeat(81)), "The role has more than 80 characters. Nothing was changed.");
  await refused(await ask("writer", "--role", "Poet", "--category", "x".repeat(25)), "The category has more than 24 characters. Nothing was changed.");
  await refused(await ask("writer", "--role", "a\u001b[31m"), "The role has control characters. Use only text, tabs and line breaks. Nothing was changed.");
  await refused(await as("nobody", "change", "writer", "--role", "x"), "Only a bot can change a profile, from its own terminal, and this one was not recognized. Here you can use list.");
  await refused(await ask("writer"), "Say what to change, with --role or --category.", 2);
  await refused(await ask("writer", "--description", "x"), "--description is not an option here.", 2);
});

test("a category is the same that the app would save", async () => {
  await saveProfile("reviewer", { category: "Área Técnica" });
  for (const text of ["área técnica", "A\u0301REA  TE\u0301CNICA", "  New\tone ", "x".repeat(24), "é".repeat(24), "🎨 Art", "a\u200bb", "\u3164", "\u2800"]) {
    const { code, stderr } = await ask("writer", "--category", text);
    assert.deepEqual([code, stderr], [0, ""]);
    assert.equal((await saved("writer"))[1] ?? "", categoryFrom(text, ["Área Técnica"]));
  }
});

test("the list has every bot, with its name and its folder", async () => {
  await saveName("reviewer", "poppy");
  await ask("poppy", "--role", "QA");
  assert.equal((await as("writer", "list")).stdout, "planner. Role: none. Category: none.\npoppy (folder reviewer). Role: QA. Category: none.\nwriter. Role: Editor. Category: Product.\n");
});

test("a change of the user in another field doesn't take the new role back", async () => {
  await loadProfiles();
  await ask("writer", "--role", "Poet");
  await saveProfile("writer", { description: "Writes verses" });
  const [row] = await query`select role, description from bot_profiles where bot = 'writer'`;
  assert.deepEqual(row, { role: "Poet", description: "Writes verses" });
});
