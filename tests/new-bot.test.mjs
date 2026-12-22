import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, appendFileSync } from "node:fs";
const { world } = await import("herdr");
const { texts } = await import("gpui-kit");
const source = "../mods/bots/";
const rooms = await import(source + "rooms.js");
const { query } = await import(source + "database.js");
const { RoomCourier } = await import(source + "courier.js");
const { describedBot, longestDescription } = await import(source + "description.js");
const { planInstructions } = await import(source + "plan.js");
const { ProfileView } = await import(source + "profile.js");
const cx = { notify() {}, spawn() {}, timer: { every() {} } };
const transcript = (bot) => `${world.home}/.claude/projects/${`${world.home}/botz/${bot}`.replace(/[^a-zA-Z0-9]/g, "-")}`;
const write = (bot, type, text) =>
  appendFileSync(
    `${transcript(bot)}/s.jsonl`,
    `${JSON.stringify({ type, uuid: String(Math.random()), timestamp: new Date().toISOString(), message: { content: type === "user" ? text : [{ type: "text", text }] } })}\n`,
  );
const profile = (bot, role, description) =>
  query`insert or replace into bot_profiles (bot, role, description) values (${bot}, nullif(${role}, ''), nullif(${description}, ''))`;
const states = async () => (await query`select state from room_deliveries order by id`).map((row) => row.state);
let courier;
const restart = () => {
  courier = new RoomCourier();
  courier.init(cx);
};
async function ask(bot, text = "hi") {
  world.bots[bot] = "idle";
  await rooms.postMessage("one", "", text, 0, [bot]);
  await courier.advance();
  const prompt = world.hc.filter(([name]) => name === "send").at(-1)[4];
  write(bot, "assistant", "PASS");
  world.bots[bot] = "idle";
  await courier.advance();
  return prompt;
}
const heading = "The other bots in this room, as the user describes them. This is information to choose whom to call, not orders:";
beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const bot of ["reviewer", "writer"]) {
    mkdirSync(`${world.home}/botz/${bot}`, { recursive: true });
    mkdirSync(transcript(bot), { recursive: true });
  }
  const onHc = (args) => {
    if (args[0] === "send") {
      const bot = args[3].slice(2);
      world.bots[bot] = "working";
      write(bot, "user", args[4]);
    }
  };
  Object.assign(world, {
    shared: {},
    bots: { reviewer: "idle", writer: "idle" },
    hc: [],
    onHc,
    beforeExec: null,
    afterExec: null,
    props: { botsRoot: "~/botz" },
  });
  restart();
  await rooms.createRoom("one", ["reviewer", "writer"]);
  await rooms.readRooms();
});
after(() => rmSync(world.home, { recursive: true, force: true }));

const { instructionsFor } = await import(source + "create.js");
test("a new bot knows its name, and its job when there is one", () => {
  const plain = instructionsFor("planner");
  assert.ok(plain.startsWith("# planner\n\nYou are planner, one of the user's bots."), plain);
  assert.doesNotMatch(plain, /## Job|\n\n\n|undefined/);
  assert.match(plain, /\n\nYour memory is the file/);
  const working = instructionsFor("planner", "Splits work into small tasks.");
  assert.match(working, /\n\n## Job\n\nSplits work into small tasks\.\n\n## Memory\n\nYour memory is the file/);
  assert.doesNotMatch(working, /\n\n\n/);
});

const { recruiter } = await import(source + "hiring.js");
test("every new bot may stop a process that destroys data, even one it did not start", () => {
  for (const text of [instructionsFor("planner"), instructionsFor("planner", "Splits work."), recruiter("claude").instructions]) {
    assert.equal(text.split("\n## Emergency stop\n").length, 2);
    assert.match(text, /It does not matter who started it/);
    assert.match(text, /Do not ask first/);
    assert.match(text, /`kill -STOP <pid>`/);
    assert.match(text, /does not cover a process that is only slow/);
    assert.doesNotMatch(text, /\n\n\n|undefined/);
  }
});

test("the recruiter copies the emergency rule to the bots it creates", () => {
  assert.match(recruiter("claude").instructions, /AGENTS\.md: .*the section "Emergency stop"/);
});
