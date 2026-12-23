import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync } from "node:fs";
import { cx, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const { press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { saveResponses } = await import(base + "usage-store.js");
const { UsageReader } = await import(base + "usage.js");
const { todayText, usageSection } = await import(base + "usage-view.js");
const { projectFolder } = await import(base + "transcript.js");
const { UsagePanel } = await import(base + "usage-panel.js");
const { TeamView } = await import(base + "team-view.js");

const oneMinute = 60000;
const oneDay = 24 * 60 * oneMinute;
const daysAgo = (days) => new Date(Date.now() - days * oneDay).toISOString();
const answer = (id, input, cached, output, time = daysAgo(0), model = "opus") => ({ id, model, time, input, written: 0, cached, output });

let reader;
let panel;
beforeEach(async () => {
  await prepare();
  Object.assign(world, { beforeExec: null, afterExec: null, props: { botsRoot: "~/botz" } });
  reader = new UsageReader();
  reader.init(cx);
  reader.names = ["planner", "writer", "reviewer"];
  panel = new UsagePanel();
  panel.init();
});

const drawn = () => texts(panel.render());
const after = (shown, label, count = 4) => shown.slice(shown.indexOf(label) + 1, shown.indexOf(label) + 1 + count);
const clickOn = (id) => press(panel.render(), id, cx);
const failWhen = (part) => (world.beforeExec = (sql) => {
  if (sql.includes(part)) throw new Error("database is locked\nmore");
});
const useClock = (context, now) => context.mock.timers.enable({ apis: ["Date"], now });

async function useTeam() {
  await saveResponses("claude", "writer", "w", [answer("a", 10, 100, 5), answer("b", 1, 20, 2, daysAgo(3), "haiku"), answer("c", 3, 0, 3, daysAgo(40))]);
  await saveResponses("devin", "planner", "p", [answer("d", 7, 200, 1), answer("e", 4, 0, 4, daysAgo(3))]);
  await saveResponses("claude", "gone", "g", [answer("f", 2, 30, 1)]);
  await reader.read();
}

test("the total is the sum of the bots, from the highest, with the removed ones", async () => {
  await useTeam();
  const shown = drawn();
  assert.deepEqual(after(shown, "Team"), ["356", "19", "7", "330"]);
  assert.deepEqual(after(shown, "▸ planner"), ["208", "7", "1", "200"]);
  assert.deepEqual(after(shown, "▸ writer"), ["115", "10", "5", "100"]);
  assert.deepEqual(after(shown, "▸ gone · removed"), ["33", "2", "1", "30"]);
  assert.deepEqual(after(shown, "▸ reviewer", 1), ["None"]);
  assert.deepEqual(shown.filter((text) => text.startsWith("▸")), ["▸ planner", "▸ writer", "▸ gone · removed", "▸ reviewer"]);
  await saveResponses("claude", "reviewer", "r", [answer("h", 900, 0, 0)]);
  await reader.read();
  assert.deepEqual(drawn().filter((text) => text.startsWith("▸")), ["▸ reviewer", "▸ planner", "▸ writer", "▸ gone · removed"]);
});

test("the period changes the team and each bot, and each bot equals its profile", async () => {
  await useTeam();
  clickOn("usage-week");
  assert.deepEqual(after(drawn(), "Team"), ["387", "24", "13", "350"]);
  assert.deepEqual(after(drawn(), "▸ writer"), ["138", "11", "7", "120"]);
  clickOn("usage-total");
  assert.deepEqual(after(drawn(), "Team"), ["393", "27", "16", "350"]);
  assert.deepEqual(after(drawn(), "▸ writer"), ["144", "14", "10", "120"]);
  const [, month, day, year] = new Date(daysAgo(40)).toDateString().split(" ");
  assert.ok(drawn().includes(`All time starts on ${month} ${Number(day)}, ${year}, the date of the first answer that the app has.`));
  clickOn("usage-writer");
  const profile = texts(usageSection("writer"));
  const total = profile.slice(profile.indexOf("Total"));
  assert.deepEqual(after(total, "Claude Code · opus", 3), ["13", "8", "100"]);
  assert.deepEqual(after(drawn(), "Claude Code · opus"), ["121", "13", "8", "100"]);
  assert.deepEqual(after(total, "Claude Code · haiku", 3), ["1", "2", "20"]);
  assert.deepEqual(after(drawn(), "Claude Code · haiku"), ["23", "1", "2", "20"]);
});

test("a bot on Devin shows its tokens and that its limits are not available", async () => {
  world.shared["bots.agents"] = { planner: "devin", writer: "claude", reviewer: "claude" };
  await useTeam();
  clickOn("usage-planner");
  const shown = drawn();
  assert.deepEqual(after(shown, "Devin · opus"), ["208", "7", "1", "200"]);
  assert.equal(shown.filter((text) => text === "Devin limits · Not available").length, 2);
  clickOn("usage-planner");
  assert.ok(!drawn().includes("Devin · opus"));
});

test("numbers that an agent did not save are not available, never zero", async () => {
  await saveResponses("droid", "writer", "w", [{ id: "a", model: "m", time: daysAgo(0), input: null, written: null, cached: null, output: null }]);
  await saveResponses("claude", "planner", "p", [answer("b", 1234567, 0, 0)]);
  await reader.read();
  assert.deepEqual(after(drawn(), "▸ writer", 1), ["Not available"]);
  assert.deepEqual(after(drawn(), "Team"), ["1,234,567", "1,234,567", "0", "0"]);
  assert.ok(drawn().includes("Droid did not save the numbers of some answers."));
});

test("a limit that already renewed is not shown as a current one", async () => {
  await useTeam();
  const limit = (name, resets) => ({ name, percent: 40, resets, high: false });
  world.shared["bots.usage"].quota = { time: daysAgo(0), limits: [limit("Session", daysAgo(1)), limit("Week", daysAgo(-2))] };
  const text = drawn().find((shown) => shown.startsWith("Claude Code limits"));
  assert.match(text, /^Claude Code limits · Week 40% used, resets \w+ \d+ · Saved \d\d:\d\d$/);
});

test("a reading that fails after midnight says so in the panel, the profile and the card", async (context) => {
  const evening = new Date(2026, 2, 10, 23, 58).getTime();
  useClock(context, evening);
  await saveResponses("claude", "writer", "w", [answer("a", 10, 100, 5)]);
  await reader.read();
  assert.ok(drawn().includes("Read today at 23:58"));
  context.mock.timers.setTime(evening + 7 * oneMinute);
  assert.equal(after(drawn(), "Team", 1)[0], "Reading");
  failWhen("with periods");
  await reader.read();
  const failure = "Couldn't read the usage: database is locked · Last good reading: yesterday at 23:58";
  const profile = texts(usageSection("writer"));
  assert.ok(drawn().includes(failure));
  assert.ok(profile.includes(failure));
  assert.equal(after(drawn(), "Team", 1)[0], "Not read");
  assert.equal(after(drawn(), "▸ writer", 1)[0], "Not read");
  assert.equal(after(profile, "Today", 1)[0], "Not read");
  assert.ok(![...drawn(), ...profile].includes("None"));
  assert.equal(todayText("writer"), "Usage today not read");
  world.beforeExec = null;
  await reader.read();
  assert.ok(drawn().includes("Read today at 00:05"));
  assert.ok(!drawn().includes(failure));
  assert.equal(after(drawn(), "Team", 1)[0], "None");
});

test("a reading that never worked shows no time and no zero", async () => {
  failWhen("with periods");
  await reader.read();
  assert.ok(drawn().includes("Couldn't read the usage: database is locked"));
  assert.equal(after(drawn(), "▸ writer", 1)[0], "Not read");
  assert.ok(!drawn().some((text) => text.startsWith("Read ")));
});

test("when only one bot fails, the others are right and its last good time stays", async (context) => {
  const noon = new Date(2026, 2, 10, 12, 0).getTime();
  useClock(context, noon);
  await reader.read();
  const folder = projectFolder(`${world.home}/botz/writer`);
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0);
  context.after(() => chmodSync(folder, 0o755));
  for (const minutes of [5, 10]) {
    context.mock.timers.setTime(noon + minutes * oneMinute);
    await reader.read();
    const failure = drawn().find((text) => text.startsWith("Couldn't read all the usage of writer: "));
    assert.match(failure, /Permission denied · Last good reading: today at 12:00$/);
    assert.ok(texts(usageSection("writer")).includes(failure));
    assert.ok(!texts(usageSection("planner")).includes(failure));
    assert.equal(after(drawn(), "▸ writer", 1)[0], "Not read");
    assert.equal(after(drawn(), "▸ planner", 1)[0], "None");
  }
});

test("a reading that failed is tried again after a minute", async (context) => {
  useClock(context, new Date(2026, 2, 10, 12, 0).getTime());
  failWhen("with periods");
  await reader.read();
  assert.equal(reader.isDue(), false);
  context.mock.timers.setTime(Date.now() + oneMinute);
  assert.equal(reader.isDue(), true);
  world.beforeExec = null;
  await reader.read();
  context.mock.timers.setTime(Date.now() + 5 * oneMinute);
  assert.equal(reader.isDue(), false);
});

test("the read time is written at most once a minute when nothing changed", async (context) => {
  useClock(context, new Date(2026, 2, 10, 12, 0).getTime());
  await reader.read();
  const first = world.shared["bots.usage"].read;
  context.mock.timers.setTime(Date.now() + oneMinute / 2);
  await reader.read();
  assert.equal(world.shared["bots.usage"].read, first);
  context.mock.timers.setTime(Date.now() + oneMinute / 2);
  await reader.read();
  assert.equal(Date.parse(world.shared["bots.usage"].read) - Date.parse(first), oneMinute);
});

test("before the first reading the panel says that it is reading", () => {
  assert.ok(drawn().includes("Reading"));
  assert.ok(!drawn().includes("Team"));
});

test("the team view opens the panel", () => {
  const team = new TeamView();
  team.init();
  press(team.render(), "open-usage", cx);
  assert.equal(world.opened.at(-1).props.part, "usage");
});
