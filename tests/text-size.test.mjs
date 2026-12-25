import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle } from "./support/command.mjs";
const { world } = await import("herdr");
const { press, texts } = await import("gpui-kit");
const { default: Bots } = await import("../mods/bots/main.js");
const { Preferences } = await import("../mods/bots/preferences.js");

const realNow = Date.now;
let now;
let timers;
let notices;
const host = { ...cx, timer: { every: (time, run) => timers.push(run), after() {} } };

function part(name, more = {}) {
  world.props = { botsRoot: "~/botz", part: name, ...more };
  const mod = new Bots();
  mod.init({}, host);
  return mod;
}

function notice() {
  const mod = part("text-size", { overlay: "o1" });
  notices.push(mod);
  return mod;
}

async function zoomTo(zoom, ...mods) {
  world.settings = { zoom };
  mods.forEach((mod) => mod.render(host));
  await settle();
}

const wait = (time) => {
  now += time;
  timers.forEach((run) => run(host));
};

beforeEach(async () => {
  await prepare();
  now = 1000000;
  Date.now = () => now;
  timers = [];
  notices = [];
  Object.assign(world, { opened: [], closed: [], ran: [], settings: { zoom: 1 } });
});
afterEach(async () => {
  Date.now = realNow;
  for (const mod of notices) await mod.close(host);
});
after(cleanUp);

test("opening the app shows no notice, and a new size shows one, from any part on the screen", async () => {
  const [panel, offline] = [part("panel"), part("offline")];
  await zoomTo(1, panel, offline);
  assert.deepEqual(world.opened, []);
  await zoomTo(1.1, panel, offline);
  assert.deepEqual(world.opened.map(({ kind, props }) => [kind, props.part]), [["window", "text-size"]]);
  notice();
  await zoomTo(1.2, panel, offline);
  assert.equal(world.opened.length, 1);
});

test("after the notice closes, the next change shows it again", async () => {
  const offline = part("offline");
  await zoomTo(1, offline);
  await zoomTo(1.1, offline);
  await notice().close(host);
  await zoomTo(1.2, offline);
  assert.equal(world.opened.length, 2);
});

test("the notice shows the size now, and Reset goes back to 100%", () => {
  world.settings = { zoom: 1.1000000238 };
  const mod = notice();
  assert.deepEqual(texts(mod.render(host)), ["110%", "Reset"]);
  press(mod.render(host), "text-size-reset", host);
  assert.deepEqual(world.ran.map(([name]) => name), ["app.zoom_reset"]);
  world.settings = { zoom: 1 };
  assert.deepEqual(texts(mod.render(host)), ["100%"]);
});

test("the notice closes 3 seconds after the last change", () => {
  world.settings = { zoom: 1.1 };
  notice();
  wait(2500);
  world.settings = { zoom: 1.2 };
  wait(250);
  wait(2750);
  assert.deepEqual(world.closed, []);
  wait(250);
  assert.deepEqual(world.closed, ["o1"]);
});

test("the settings show the size and change it", () => {
  world.settings = { zoom: 1.25 };
  const view = new Preferences().render(host);
  assert.ok(texts(view).includes("Text size: 125%"));
  ["text-smaller", "text-bigger", "text-reset"].forEach((id) => press(view, id, host));
  assert.deepEqual(world.ran.map(([name]) => name), ["app.zoom_out", "app.zoom_in", "app.zoom_reset"]);
});
