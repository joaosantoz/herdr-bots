import "./support/register.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, mock, test } from "node:test";

const { world } = await import("herdr");
const { div, press, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { default: Bots } = await import(base + "main.js");
const { theme, whileDrawing } = await import(base + "drawing.js");
const { cutDrawing } = await import("./support/cut.mjs");
const { reserveBot } = await import(base + "direct-messages.js");
const { inboxPanel } = await import(base + "inbox-panel.js");
const { BotsList } = await import(base + "list.js");
const { drawnProfile, readProfile } = await import(base + "profiles.js");
const { botsRoot, drawnBot, readBot } = await import(base + "team.js");

const names = ["ana", "bia", "caio"];
const cx = { notify() {}, spawn() {}, stop_propagation() {} };
const questions = ["terminals", "agents", "theme", "bots.profiles"];
const timesAsked = (work) => {
  world.asked = [];
  work();
  const asked = questions.map((question) => world.asked.filter((other) => other === question).length);
  world.asked = null;
  return asked;
};
const drawnBy = (part) => Object.assign(new Bots(), { name: "test", part });
const drawAll = () => names.map((name) => [drawnBot(name).status, drawnProfile(name).role, theme().muted]);

beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  Object.assign(world, {
    asked: null,
    bots: { ana: "idle", bia: "working", caio: "blocked" },
    props: { botsRoot: "~/botz" },
    shared: { "bots.agents": Object.fromEntries(names.map((name) => [name, "claude"])), "bots.profiles": { ana: { role: "lead" }, bia: { role: "engineer" }, caio: { role: "writer" } }, "bots.selected": "ana" },
  });
});

afterEach(() => mock.timers.reset());

test("one drawing of the list asks Herdr once for the terminals, the agents, the colors and the profiles", () => {
  const rooms = [{ name: "team", members: names, last: {} }];
  const list = Object.assign(new BotsList(), {
    names,
    rooms,
    last: {},
    width: 264,
    waiting: { follow() {}, items: () => [], isCalled: () => false },
    changes: { follow() {} },
    results: { isActive: () => false, render: () => [] },
    search: { value: () => "" },
  });
  const view = drawnBy(list);
  let drawn;
  assert.deepEqual(timesAsked(() => (drawn = view.render(cx))), [1, 1, 1, 1]);
  names.forEach((name) => assert.ok(texts(drawn).includes(name)));
  assert.deepEqual(timesAsked(() => view.render(cx)), [1, 1, 1, 1]);
});

test("a click asks again, and never uses what the drawing kept", () => {
  let clicked;
  const view = drawnBy({
    render() {
      drawAll();
      return div().id("look").on_click(() => (clicked = [readBot("ana").status, readProfile("ana").role]));
    },
  });
  const drawn = view.render(cx);
  world.bots.ana = "blocked";
  world.shared["bots.profiles"] = { ana: { role: "writer" } };
  press(drawn, "look", cx);
  assert.deepEqual(clicked, ["blocked", "writer"]);
  cutDrawing(() => {
    world.bots.ana = "idle";
    drawAll();
  });
  world.bots.ana = "blocked";
  press(drawn, "look", cx);
  assert.deepEqual(clicked, ["blocked", "writer"]);
});

test("right after a cut drawing, a delivery asks for the bot of now", () => {
  cutDrawing(drawAll);
  world.bots.ana = "blocked";
  assert.equal(reserveBot("ana"), null);
  world.addresses = { bia: "t-new" };
  const reserved = reserveBot("bia");
  world.addresses = null;
  assert.equal(reserved.address, "t-new");
});

test("right after a cut drawing, the rows that the phone gets come from the bots of now", () => {
  const list = Object.assign(new BotsList(), { last: {}, waiting: { isCalled: () => false } });
  cutDrawing(drawAll);
  world.bots.ana = "blocked";
  world.shared["bots.profiles"] = { ana: { category: "Product" } };
  assert.deepEqual([list.bot("ana").status, list.bot("ana").category], ["blocked", "Product"]);
  assert.equal(list.room({ name: "team", members: names.slice(0, 2), last: {} }).status, "blocked");
});

test("only the files that draw use the answers of a drawing", () => {
  const folder = new URL("../mods/bots/", import.meta.url);
  const sources = readdirSync(folder).filter((file) => file.endsWith(".js")).map((file) => [file, readFileSync(new URL(file, folder), "utf8")]);
  const usersOf = (reader) => sources.filter(([, source]) => new RegExp(`\\b${reader}\\b`).test(source)).map(([file]) => file).sort();
  assert.deepEqual(usersOf("drawnBot"), ["list.js", "team-view.js", "team.js"]);
  assert.deepEqual(usersOf("drawnProfile"), ["avatar.js", "chat.js", "group-view.js", "list.js", "message-card.js", "profiles.js", "team-view.js"]);
  assert.deepEqual(usersOf("drawnTerminals|drawnAgents"), ["drawing.js", "team.js"]);
  assert.deepEqual(usersOf("drawnProfiles"), ["drawing.js", "profiles.js"]);
});

test("work that a drawing starts asks again after its first wait", async () => {
  let work;
  drawnBy({
    render() {
      work = (async () => {
        const before = drawnBot("ana").status;
        await null;
        return [before, drawnBot("ana").status];
      })();
      return div();
    },
  }).render(cx);
  world.bots.ana = "blocked";
  assert.deepEqual(await work, ["idle", "blocked"]);
});

test("a drawing that fails forgets its answers", () => {
  const view = drawnBy({
    render() {
      drawAll();
      throw new Error("no drawing");
    },
  });
  assert.throws(() => view.render(cx), /no drawing/);
  world.bots.ana = "blocked";
  assert.equal(drawnBot("ana").status, "blocked");
});

test("the answers of a drawing end 40 ms after its start, before Herdr cuts it, whenever they were asked", () => {
  whileDrawing(() => {
    mock.timers.tick(39);
    assert.equal(drawnBot("ana").status, "idle");
    world.bots.ana = "blocked";
    assert.equal(drawnBot("ana").status, "idle");
    mock.timers.tick(1);
    assert.equal(drawnBot("ana").status, "blocked");
  });
});

test("the answers of a cut drawing end too", () => {
  cutDrawing(drawAll);
  world.bots.ana = "blocked";
  mock.timers.tick(40);
  assert.equal(drawnBot("ana").status, "blocked");
});

test("the next drawing doesn't bring the answers of a cut one back", () => {
  const start = Date.now();
  cutDrawing(drawAll);
  world.bots.ana = "blocked";
  mock.timers.tick(40);
  whileDrawing(drawAll);
  mock.timers.setTime(start);
  assert.equal(drawnBot("ana").status, "blocked");
});

test("an answer isn't used when the clock of the computer goes back", () => {
  whileDrawing(() => {
    assert.equal(drawnBot("ana").status, "idle");
    world.bots.ana = "blocked";
    mock.timers.setTime(Date.now() - 1000);
    assert.equal(drawnBot("ana").status, "blocked");
  });
});

test("a drawing inside another asks for itself, and leaves the answers of the outer one as they were", () => {
  const seen = [];
  const look = () => seen.push(drawnBot("ana").status);
  const inner = (fails) => whileDrawing(() => {
    look();
    if (fails) throw new Error("no drawing");
  });
  whileDrawing(() => {
    look();
    world.bots.ana = "blocked";
    inner(false);
    look();
    assert.throws(() => inner(true), /no drawing/);
    look();
  });
  look();
  assert.deepEqual(seen, ["idle", "blocked", "idle", "blocked", "idle", "blocked"]);
});

test("each part of the screen keeps its own props, also when one is drawn inside another", () => {
  whileDrawing(() => {
    assert.ok(botsRoot().endsWith("/botz"));
    world.props = { botsRoot: "~/other" };
    whileDrawing(() => assert.ok(botsRoot().endsWith("/other")));
    assert.ok(botsRoot().endsWith("/other"));
  });
});

test("the Inbox beside a conversation is a drawing too", () => {
  const Panel = inboxPanel(null);
  const panel = Object.assign(new Panel(), { screen: { render: drawAll } });
  assert.deepEqual(timesAsked(() => panel.render(cx)), [1, 1, 1, 1]);
});

test("outside a drawing every question goes to Herdr", () => {
  assert.deepEqual(timesAsked(drawAll), [3, 3, 3, 3]);
});
