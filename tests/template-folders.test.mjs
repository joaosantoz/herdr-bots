import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { deleteTemplate, renameTemplate } = await import("../mods/bots/templates.js");
const root = () => `${world.home}/botz/.templates`;
beforeEach(() => {
  ["writer", "Old name"].forEach((name) => mkdirSync(`${root()}/${name}`, { recursive: true }));
  mkdirSync(`${world.home}/botz/editor`, { recursive: true });
  writeFileSync(`${world.home}/botz/editor/MEMORY.md`, "x");
});

test("a name that is not one folder never deletes or moves anything", async () => {
  for (const name of ["", " ", ".", "..", "../editor", "writer/..", "/", "writer/../../editor", undefined, null]) {
    await assert.rejects(async () => deleteTemplate(name), /can't be used/, `delete ${name}`);
    await assert.rejects(renameTemplate(name, "next"), /can't be used/, `rename ${name}`);
    await assert.rejects(renameTemplate("writer", name), /can't be used/, `rename to ${name}`);
  }
  assert.ok(existsSync(`${world.home}/botz/editor/MEMORY.md`) && existsSync(`${root()}/writer`));
});
test("a template is deleted and renamed, also with an old name", async () => {
  await renameTemplate("Old name", "new-name");
  assert.ok(existsSync(`${root()}/new-name`) && !existsSync(`${root()}/Old name`));
  await deleteTemplate("new-name");
  assert.ok(!existsSync(`${root()}/new-name`) && existsSync(`${root()}/writer`));
});
