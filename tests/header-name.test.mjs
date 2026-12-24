import "./support/register.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { beforeEach, test } from "node:test";

const { world } = await import("herdr");
const { BotsChat } = await import("../mods/bots/chat.js");
const { saveProfile } = await import("../mods/bots/profiles.js");

const role = "Reviews every release note, checks the links and tells the whole team what changed since last week!";

beforeEach(() => {
  Object.assign(world, { shared: {}, props: { botsRoot: "~/botz" } });
  mkdirSync(`${world.home}/botz/writer`, { recursive: true });
});

const header = (showProfile) => BotsChat.prototype.profileButton.call({ showProfile }, { name: "writer", status: "offline" });
const callsOf = (element) => element.node.calls.map(([key, values]) => `${key} ${["string", "number"].includes(typeof values[0]) ? values[0] : ""}`);

test("a long role gives its space before the name does, and the tooltip has all of it", async () => {
  await saveProfile("writer", { role });
  const [, name, shown] = header(false).node.kids;
  assert.ok(callsOf(shown).includes("flex_shrink 10000"));
  assert.ok(!callsOf(name).some((call) => call.startsWith("flex_")));
  assert.ok(callsOf(header(false)).includes(`tooltip ${role}\nProfile`));
  assert.ok(callsOf(header(true)).includes(`tooltip ${role}\nBack to the conversation`));
});

test("without a role the tooltip says only what the click does", async () => {
  await saveProfile("writer", { role: "" });
  assert.ok(callsOf(header(false)).includes("tooltip Profile"));
});

test("the button of the agent gives its space before the name does", () => {
  const smallest = (name) => BotsChat.prototype.profileButton.call({ showProfile: false }, { name, status: "offline" });
  assert.ok(callsOf(smallest("planner")).includes("min_w 102"));
  assert.ok(callsOf(smallest("a-bot-with-a-very-long-name-here")).includes("min_w 150"));
  assert.ok(callsOf(smallest("planner")).includes("flex_shrink 1000"));
});
