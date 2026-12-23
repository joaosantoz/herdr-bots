import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync } from "node:fs";
import { cx, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { saveResponses } = await import(base + "usage-store.js");
const { UsageReader } = await import(base + "usage.js");
const { todayText, usageSection } = await import(base + "usage-view.js");
const { projectFolder } = await import(base + "transcript.js");
const { UsagePanel } = await import(base + "usage-panel.js");
const { TeamView } = await import(base + "team-view.js");
const { BotsList } = await import(base + "list.js");
const { openUsage } = await import(base + "usage-panel.js");
const { openTask } = await import(base + "board.js");
const { openPlan } = await import(base + "plan-dialog.js");
const { openAgent } = await import(base + "agent.js");
const { openDuplicate } = await import(base + "template-dialog.js");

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
  assert.deepEqual(after(shown, "▸ gone", 5), ["removed", "33", "2", "1", "30"]);
  assert.equal(shown.filter((text) => text === "removed").length, 1);
  assert.deepEqual(after(shown, "▸ reviewer", 1), ["None"]);
  assert.deepEqual(shown.filter((text) => text.startsWith("▸")), ["▸ planner", "▸ writer", "▸ gone", "▸ reviewer"]);
  await saveResponses("claude", "reviewer", "r", [answer("h", 900, 0, 0)]);
  await reader.read();
  assert.deepEqual(drawn().filter((text) => text.startsWith("▸")), ["▸ reviewer", "▸ planner", "▸ writer", "▸ gone"]);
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
    const failure = drawn().find((text) => text.startsWith("Couldn't read all the usage of writer: ")).replace(" of writer", "");
    assert.match(failure, /Permission denied · Last good reading: today at 12:00$/);
    assert.ok(texts(usageSection("writer")).includes(failure));
    assert.ok(!texts(usageSection("planner")).includes(failure));
    assert.equal(after(drawn(), "▸ writer", 1)[0], "Not read");
    assert.equal(after(drawn(), "▸ planner", 1)[0], "None");
  }
  context.mock.timers.setTime(noon + 15 * oneMinute);
  failWhen("with periods");
  await reader.read();
  const failure = "Couldn't read the usage: database is locked · Last good reading: today at";
  assert.ok(texts(usageSection("writer")).includes(`${failure} 12:00`));
  assert.ok(texts(usageSection("planner")).includes(`${failure} 12:10`));
  assert.ok(drawn().includes(`${failure} 12:10`));
});

test("a bot that was never read has no last good time, and is being read before its first reading", async () => {
  await reader.read();
  world.shared["bots.agents"] = { ...world.shared["bots.agents"], constructor: "claude" };
  assert.equal(after(drawn(), "▸ constructor", 1)[0], "Reading");
  const value = world.shared["bots.usage"];
  world.shared["bots.usage"] = { ...value, failed: { constructor: "broken" } };
  assert.ok(drawn().includes("Couldn't read all the usage of constructor: broken"));
  assert.ok(texts(usageSection("constructor")).includes("Couldn't read all the usage: broken"));
});

test("bots that fail for the same reason share one line, inside the part that scrolls", async () => {
  await reader.read();
  const failed = { planner: "no such table", writer: "no such table", reviewer: "" };
  world.shared["bots.usage"] = { ...world.shared["bots.usage"], failed };
  const lines = texts(find(panel.render(), "usage-table")).filter((text) => text.startsWith("Couldn't"));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Couldn't read all the usage of planner, writer: no such table · Last/);
  assert.match(lines[1], /^Couldn't read all the usage of reviewer: unknown error · Last/);
});

test("usage without a date is explained in every period", async () => {
  await saveResponses("droid", "writer", "w", [answer("a", 5, 0, 500, null)]);
  await reader.read();
  for (const period of ["today", "week", "total"]) {
    clickOn(`usage-${period}`);
    assert.ok(drawn().includes("Droid saved no date for part of this. It counts only in All time."));
  }
  assert.deepEqual(after(drawn(), "▸ writer"), ["505", "5", "500", "0"]);
});

test("an old answer without numbers is noted only in its periods, and one without a date in all of them", async () => {
  const unsaved = (id, time) => ({ id, model: "m", time, input: null, written: null, cached: null, output: null });
  const note = "Droid did not save the numbers of some answers.";
  await saveResponses("claude", "writer", "w", [answer("a", 5, 0, 5)]);
  await saveResponses("droid", "writer", "d", [unsaved("b", daysAgo(40))]);
  await reader.read();
  assert.ok(!drawn().includes(note));
  clickOn("usage-total");
  assert.ok(drawn().includes(note));
  await saveResponses("droid", "writer", "d", [unsaved("c", null)]);
  await reader.read();
  clickOn("usage-today");
  assert.ok(drawn().includes(note));
});

test("the value of an older version of the app is drawn", () => {
  world.shared["bots.usage"] = { day: "2020-1-1", totals: [], limits: [], quota: null, error: null };
  assert.equal(after(drawn(), "Team", 1)[0], "Reading");
  assert.equal(after(texts(usageSection("writer")), "Today", 1)[0], "Reading");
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
  context.mock.timers.setTime(Date.now() - 60 * oneMinute);
  await reader.read();
  assert.equal(Date.parse(world.shared["bots.usage"].read), Date.now());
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

test("a clock that goes back doesn't stop the new try of a reading that failed", (context) => {
  const now = Date.now();
  useClock(context, now);
  reader.failedAt = now;
  context.mock.timers.setTime(now + oneMinute - 1);
  assert.equal(reader.isDue(), false);
  reader.failedAt = now + 60 * oneMinute;
  assert.equal(reader.isDue(), true);
});

const removedBots = () => drawn().filter((text) => text === "removed").length;
const unlistedText = () => `Couldn't open ${world.home}/botz. The numbers are not being updated, and the bots that have no usage in this period are missing.`;

async function loseFolder() {
  const root = `${world.home}/botz`;
  const list = new BotsList();
  list.init({ ...cx, spawn() {}, timer: { every() {} } });
  chmodSync(root, 0o300);
  try {
    await list.load(cx).catch(() => {});
    const limit = performance.now() + 10000;
    while (Object.keys(world.shared["bots.agents"]).length > 0 && performance.now() < limit) await new Promise((resolve) => setTimeout(resolve, 5));
  } finally {
    chmodSync(root, 0o700);
  }
  assert.deepEqual(world.shared["bots.agents"], {});
  return list;
}

test("the card of a bot says that its numbers of today may be old after a failed reading, and only its card", async () => {
  await useTeam();
  assert.deepEqual([todayText("writer"), todayText("planner")], ["115 tokens today", "208 tokens today"]);
  const usage = world.shared["bots.usage"];
  world.shared["bots.usage"] = { ...usage, failed: { writer: "database is locked" } };
  assert.deepEqual([todayText("writer"), todayText("planner")], ["115 today · may be old", "208 tokens today"]);
  world.shared["bots.usage"] = usage;
  failWhen("with periods");
  await reader.read();
  world.beforeExec = null;
  assert.deepEqual([todayText("writer"), todayText("planner")], ["115 today · may be old", "208 today · may be old"]);
  world.shared["bots.usage"] = usage;
  world.shared["bots.unlisted"] = true;
  assert.equal(todayText("writer"), "115 today · may be old");
  world.shared["bots.unlisted"] = false;
  assert.equal(todayText("writer"), "115 tokens today");
});

test("the team view doesn't say that there are no bots when their folder can't be opened", async () => {
  const team = new TeamView();
  team.init(cx);
  const list = await loseFolder();
  assert.ok(texts(team.render()).includes(`Couldn't open ${world.home}/botz`));
  assert.ok(!texts(team.render()).includes("No bots yet"));
  await list.load(cx);
  assert.ok(texts(team.render()).includes("writer"));
});

test("the profile says that the numbers aren't being updated, with the time of the panel, until the folder opens again", async () => {
  await useTeam();
  const list = await loseFolder();
  const read = drawn().find((text) => text.startsWith("Read "));
  const notice = `Couldn't open ${world.home}/botz. The numbers are not being updated · ${read}`;
  assert.ok(texts(usageSection("writer")).includes(notice));
  assert.equal(todayText("writer"), "115 today · may be old");
  await list.load(cx);
  assert.ok(!texts(usageSection("writer")).some((text) => text.includes("not being updated")));
});

test("after midnight, with the bots folder closed, today in the profile says Not read instead of Reading", async (context) => {
  useClock(context, new Date(2026, 2, 10, 23, 59).getTime());
  await useTeam();
  const list = await loseFolder();
  context.mock.timers.setTime(new Date(2026, 2, 11, 0, 1).getTime());
  assert.equal(after(texts(usageSection("writer")), "Today", 1)[0], "Not read");
  assert.deepEqual(after(drawn(), "Team", 1), ["Not read"]);
  await list.load(cx);
  assert.equal(after(texts(usageSection("writer")), "Today", 1)[0], "Reading");
});

test("with the bots folder closed and no usage read yet, the profile says Not read", async () => {
  await useTeam();
  await loseFolder();
  delete world.shared["bots.usage"];
  const shown = texts(usageSection("writer"));
  assert.ok(shown.includes("Not read"));
  assert.ok(!shown.includes("Reading"));
});

test("a bots folder that can't be opened marks no bot as removed, and the panel says so", async () => {
  await useTeam();
  const list = await loseFolder();
  const shown = drawn();
  assert.ok(shown.includes(unlistedText()));
  assert.ok(!shown.includes("removed"));
  assert.deepEqual(after(shown, "▸ writer"), ["115", "10", "5", "100"]);
  clickOn("usage-writer");
  assert.ok(drawn().includes("Claude Code · opus"));
  assert.equal(drawn().filter((text) => text.startsWith("Claude Code limits")).length, 1);
  world.shared["bots.usage"].totals = [];
  assert.deepEqual(after(drawn(), "Team", 1), ["Not read"]);
  delete world.shared["bots.usage"];
  assert.ok(drawn().includes(unlistedText()));
  assert.ok(!drawn().includes("Reading"));
  await reader.read();
  await list.load(cx);
  assert.ok(!drawn().includes(unlistedText()));
  assert.equal(removedBots(), 1);
});

test("the panel says that the bots folder can't be opened also when the database is locked", async () => {
  await useTeam();
  const list = new BotsList();
  list.init({ ...cx, spawn() {}, timer: { every() {} } });
  failWhen("select name, agent from bots");
  chmodSync(`${world.home}/botz`, 0o300);
  try {
    await assert.rejects(list.load(cx));
  } finally {
    chmodSync(`${world.home}/botz`, 0o700);
  }
  assert.ok(drawn().includes(unlistedText()));
});

test("when the bots folder opens again, the team is loaded before a bot is marked as removed", async () => {
  await useTeam();
  const list = await loseFolder();
  failWhen("select name, agent from bots");
  await assert.rejects(list.load(cx), /database is locked/);
  assert.equal(removedBots(), 0);
  assert.ok(drawn().includes(unlistedText()));
  const seen = [];
  world.beforeExec = () => seen.push(removedBots());
  await list.load(cx);
  world.beforeExec = null;
  assert.ok(seen.includes(0));
  assert.ok(seen.every((count) => count <= 1), String(seen));
  assert.equal(removedBots(), 1);
});

function holdAgents() {
  const held = Promise.withResolvers();
  const reached = Promise.withResolvers();
  world.afterExec = async (sql) => {
    if (!sql.includes("select name, agent from bots")) return;
    world.afterExec = null;
    reached.resolve();
    await held.promise;
  };
  return { reached: reached.promise, release: held.resolve };
}

test("a loading that began before the bots folder failed doesn't hide the failure", async () => {
  await useTeam();
  const list = new BotsList();
  list.init({ ...cx, spawn() {}, timer: { every() {} } });
  await list.load(cx);
  const held = holdAgents();
  const older = list.loadTeam();
  await held.reached;
  chmodSync(`${world.home}/botz`, 0o300);
  try {
    await list.load(cx).catch(() => {});
  } finally {
    chmodSync(`${world.home}/botz`, 0o700);
  }
  held.release();
  await older;
  assert.ok(drawn().includes(unlistedText()));
  assert.equal(removedBots(), 0);
});

test("a loading that began before the bots were listed doesn't empty the team", async () => {
  await useTeam();
  const list = new BotsList();
  list.init({ ...cx, spawn() {}, timer: { every() {} } });
  const held = holdAgents();
  const older = list.loadTeam();
  await held.reached;
  await list.load(cx);
  held.release();
  await older;
  assert.ok(!drawn().includes(unlistedText()));
  assert.equal(removedBots(), 1);
  assert.equal(list.usage.isDue(), true);
});

test("while the bots folder can't be opened, the usage is not read again and keeps its time", async () => {
  await useTeam();
  const list = await loseFolder();
  await list.loadMessages(cx);
  assert.equal(list.usage.pending, false);
  assert.ok(drawn().includes(unlistedText()));
  reader.follow(["writer"]);
  reader.day = "2020-1-1";
  assert.equal(reader.isDue(), false);
  await list.load(cx);
  assert.equal(list.usage.pending, true);
  assert.equal(reader.isDue(), true);
});

test("a dialog that is taller than the window takes a share of it, with the zoom counted", () => {
  const heights = (height, zoom) => {
    world.opened = [];
    world.settings = zoom ? { zoom } : {};
    globalThis.window = { viewport_size: () => ({ width: 760, height }) };
    openUsage();
    openTask(1);
    openPlan({ id: 1, title: "x", bot: "writer", plan: "[]" });
    openAgent({ name: "writer" });
    openDuplicate("writer");
    return world.opened.map((opened) => opened.height);
  };
  try {
    assert.deepEqual(heights(900), [600, 600, 560, 520, 520]);
    assert.deepEqual(heights(900, 1.25), [600, 600, 560, 520, 520]);
    assert.deepEqual(heights(600), [0.95, 0.95, 560, 520, 520]);
    assert.deepEqual(heights(600, 1.25), [0.95, 0.95, 0.95, 0.95, 0.95]);
  } finally {
    delete globalThis.window;
    world.settings = null;
  }
  openUsage();
  assert.equal(world.opened.at(-1).height, 600);
});
