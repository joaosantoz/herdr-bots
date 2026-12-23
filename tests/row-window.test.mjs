import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle as finish } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { RowWindow, heightOfText } = await import(base + "row-window.js");
const { query } = await import(base + "database.js");
const { Conversation } = await import(base + "conversation.js");
const { readDraft, roomDraft } = await import(base + "drafts.js");

const viewport = 600;
const guess = 100;
const real = 160;
const gap = 10;
let scroll;
let rows;
let window;

const list = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => ({ id: from + index }));
const callOf = (element, name) => element.node.calls.find(([key]) => key === name)?.[1];
const isFull = (element) => element.node.kids.length > 0;

function fakeScroll() {
  const state = { y: 0, height: 0, asked: [] };
  return Object.assign(state, {
    offset: () => ({ y: state.y }),
    viewport_size: () => ({ height: viewport }),
    content_size: () => ({ height: state.height }),
    scroll_to_item: (index) => state.asked.push(index),
  });
}

function reveal(place) {
  if (!place) return 0;
  if (place.start < scroll.y) return place.start;
  return Math.max(scroll.y, place.end - viewport);
}

function layOut(heights = () => real, rounded = (value) => value) {
  window.choose(rows);
  window.finish();
  let end = 12;
  const places = rows.map((row) => {
    const element = window.draw(row, () => "content");
    const inner = element.node.kids[0];
    if (inner) callOf(inner, "on_size_change")[0]({ width: 700, height: heights(row) }, cx);
    const height = callOf(element, "h")?.[0] ?? heights(row);
    const start = rounded(end + (callOf(element, "mt")?.[0] ?? 0));
    end = rounded(rounded(start + height) + gap);
    return { id: row.id, start, end: start + height, full: Boolean(inner) };
  });
  scroll.height = Math.max(viewport, end - gap);
  const asked = scroll.asked.splice(0).at(-1);
  if (asked !== undefined) scroll.y = reveal([...places, { start: end, end: end + 1 }][asked]);
  scroll.y = Math.min(scroll.y, scroll.height - viewport);
  return places;
}

const onScreen = (places) => places.filter((place) => place.end > scroll.y && place.start < scroll.y + viewport);
const topOf = (places, id) => places.find((place) => place.id === id).start - scroll.y;
const settle = () => {
  let places = layOut();
  for (let turn = 0; turn < 60 && window.advance(); turn += 1) places = layOut();
  return places;
};

beforeEach(async () => {
  await prepare();
  scroll = fakeScroll();
  window = new RowWindow(scroll, () => guess, { gap, top: 12 });
  rows = list(1, 200);
});
after(cleanUp);

test("only the rows near the screen are drawn, and the screen has no empty space", () => {
  window.goToEnd();
  const places = layOut();
  assert.ok(places.filter((place) => place.full).length < 25);
  assert.ok(onScreen(places).every((place) => place.full));
  assert.equal(onScreen(places).at(-1).id, 200);
});

test("at the end, the rows above are measured little by little and the end stays on the screen", () => {
  window.goToEnd();
  let places = layOut();
  let turns = 0;
  while (turns < 60 && window.advance()) {
    places = layOut();
    turns += 1;
    assert.ok(places.filter((place) => place.full).length < 35);
    assert.equal(scroll.y, scroll.height - viewport);
  }
  assert.ok(turns > 5 && turns < 60, `${turns} turns`);
  assert.equal(window.heights.size, 200);
});

test("the text being read stays in its place when the rows above get their real height", () => {
  window.goToEnd();
  layOut();
  window.leaveAim();
  for (let turn = 0; turn < 40; turn += 1) {
    scroll.y -= 150;
    const before = layOut();
    const [first] = onScreen(before);
    const top = topOf(before, first.id);
    window.advance();
    const later = layOut();
    assert.equal(topOf(later, first.id), top, `turn ${turn}`);
    assert.ok(onScreen(later).every((place) => place.full));
  }
});

test("the text being read stays in its place when new rows arrive and the oldest leave", () => {
  window.goToEnd();
  settle();
  scroll.y -= 5000;
  window.leaveAim();
  const before = layOut();
  const [first] = onScreen(before);
  const top = topOf(before, first.id);
  rows = list(7, 206);
  assert.equal(topOf(layOut(), first.id), top);
  assert.equal(topOf(layOut(), first.id), top);
});

test("the text being read stays in its place when a row above changes its height later", () => {
  window.goToEnd();
  settle();
  scroll.y -= 5000;
  window.leaveAim();
  const before = layOut();
  const [first] = onScreen(before);
  const top = topOf(before, first.id);
  const taller = (row) => (row.id === first.id - 1 ? 400 : real);
  assert.equal(topOf(layOut(taller), first.id), top);
  assert.equal(window.advance(), true);
  assert.equal(topOf(layOut(taller), first.id), top);
});

test("the space left by the rows that are gone ends when the user reaches the start", () => {
  window.goToEnd();
  settle();
  scroll.y = window.shown.lead + 2000;
  layOut();
  rows = list(4, 200);
  layOut();
  assert.ok(window.shown.lead > 0);
  scroll.y = 100;
  let asked = 0;
  window.followScroll({ notify: () => (asked += 1) });
  assert.equal(asked, 1);
  const places = layOut();
  assert.equal(topOf(places, 4) + scroll.y, 12);
  assert.ok(topOf(places, 4) >= 0);
  assert.equal(onScreen(places)[0].id, 4);
});

test("a row far from the screen can be reached, and it is drawn", () => {
  window.goToEnd();
  settle();
  window.goTo(49);
  const places = layOut();
  assert.ok(onScreen(places).some((place) => place.id === 50));
  assert.ok(onScreen(places).every((place) => place.full));
});

test("a row that is found stays in its place after the rows around it are measured", () => {
  window.goToEnd();
  layOut();
  window.goTo(49);
  const top = topOf(layOut(), 50);
  for (let turn = 0; turn < 5; turn += 1) {
    window.advance();
    assert.equal(topOf(layOut(), 50), top);
  }
});

test("a short list has no space above its first row", () => {
  rows = list(1, 3);
  window.goToEnd();
  const places = settle();
  assert.equal(topOf(places, 1), 12);
});

test("a drawing that is cut changes nothing: the next one still goes to the end, and still holds the text being read", () => {
  window.goToEnd();
  window.choose(rows);
  scroll.asked = [];
  assert.equal(onScreen(layOut()).at(-1).id, 200);
  settle();
  scroll.y -= 5000;
  window.leaveAim();
  const before = layOut();
  const [first] = onScreen(before);
  const top = topOf(before, first.id);
  rows = list(7, 206);
  window.choose(rows);
  assert.equal(topOf(layOut(), first.id), top);
});

test("a list that Herdr did not place yet waits, and then opens at the end", () => {
  window.goToEnd();
  window.choose(rows);
  window.finish();
  window.advance();
  window.followScroll({ notify: () => assert.fail("too early") });
  scroll.height = 200000;
  window.advance();
  scroll.asked = [];
  assert.equal(onScreen(layOut()).at(-1).id, 200);
  assert.equal(onScreen(settle()).at(-1).id, 200);
});

test("a list that gets shorter while it goes to the end stays at the end", () => {
  window.goToEnd();
  layOut();
  rows = list(1, 199);
  const places = layOut();
  assert.equal(onScreen(places).at(-1).id, 199);
  assert.equal(onScreen(settle()).at(-1).id, 199);
});

test("a row that was asked for and is gone shows the end, not an empty screen", () => {
  window.goTo(199);
  rows = list(1, 150);
  assert.equal(onScreen(layOut()).at(-1).id, 150);
});

test("near the start, the reader stays there when the oldest rows leave, even with two drawings at once", () => {
  window.goToEnd();
  settle();
  scroll.y = window.shown.lead + 20;
  layOut();
  rows = list(4, 203);
  layOut();
  assert.equal(onScreen(layOut())[0].id, 4);
  assert.equal(onScreen(settle())[0].id, 4);
});

test("with a zoom, the screen rests after the rows are measured", () => {
  world.settings = { ...world.settings, zoom: 1.1 };
  window.goToEnd();
  layOut();
  let turns = 0;
  while (turns < 100 && window.advance()) {
    layOut();
    turns += 1;
  }
  world.settings = { ...world.settings, zoom: 1 };
  assert.ok(turns < 60, `${turns} turns`);
});

test("a list that is not on the screen asks for no drawing", () => {
  window.goToEnd();
  layOut();
  window.finish();
  assert.equal(window.advance(), false);
});

test("a list that starts at the top is measured downwards, so a quick scroll does not move the text", () => {
  settle();
  scroll.y = 9000;
  const before = layOut();
  const [first] = onScreen(before);
  const top = topOf(before, first.id);
  assert.equal(window.heights.size, 200);
  assert.equal(topOf(settle(), first.id), top);
});

test("a row that never tells its height does not keep the screen busy", () => {
  window.goToEnd();
  layOut();
  window.measure = () => {};
  let turns = 0;
  while (turns < 100 && window.advance()) {
    layOut();
    turns += 1;
  }
  assert.ok(turns < 60, `${turns} turns`);
});

test("after a drawing that was cut, the rows far from the screen are left alone", () => {
  window.goToEnd();
  layOut();
  window.stopMeasuring();
  assert.equal(window.advance(), false);
  assert.ok(window.heights.size < 25);
  window.restsUntil = Date.now() - 1;
  assert.equal(window.advance(), true);
});

test("a turn of the wheel while the list opens does not send it to the start", () => {
  window.goToEnd();
  window.choose(rows);
  window.finish();
  scroll.height = 200000;
  window.followScroll({ notify() {} });
  assert.equal(onScreen(layOut()).at(-1).id, 200);
});

test("a turn of the wheel right after the list went to the start is not undone", () => {
  window.goToEnd();
  settle();
  scroll.y = 100;
  layOut();
  scroll.y += 300;
  window.followScroll({ notify() {} });
  const { y } = scroll;
  layOut();
  assert.equal(scroll.y, y);
});

test("a found row taller than the screen stays in its place when it is drawn again", () => {
  const heights = (row) => (row.id === 50 ? 1500 : real);
  window.goToEnd();
  layOut(heights);
  window.goTo(49);
  const top = topOf(layOut(heights), 50);
  assert.equal(topOf(layOut(heights), 50), top);
  assert.equal(topOf(layOut(heights), 50), top);
  window.goTo(49);
  scroll.y += 20000;
  assert.ok(onScreen(layOut(heights)).some((place) => place.id === 50));
});

test("a found row is still asked for while Herdr did not scroll to it", () => {
  window.goToEnd();
  settle();
  window.goTo(49);
  window.choose(rows);
  window.finish();
  scroll.asked = [];
  window.advance();
  window.choose(rows);
  window.finish();
  assert.deepEqual(scroll.asked, [49]);
  assert.ok(onScreen(layOut()).some((place) => place.id === 50));
  assert.ok(onScreen(settle()).some((place) => place.id === 50));
});

test("the end is still asked for while Herdr did not scroll to it", () => {
  window.goToEnd();
  settle();
  window.goTo(49);
  settle();
  window.goToEnd();
  window.choose(rows);
  window.finish();
  scroll.asked = [];
  window.advance();
  window.choose(rows);
  window.finish();
  assert.deepEqual(scroll.asked, [200]);
  assert.equal(onScreen(settle()).at(-1).id, 200);
});

test("the screen rests at the end when Herdr adds the heights with less precision", () => {
  const heights = () => 160.46;
  rows = list(1, 400);
  window.goToEnd();
  layOut(heights, Math.fround);
  for (let turn = 0; turn < 100 && window.advance(); turn += 1) layOut(heights, Math.fround);
  assert.equal(window.heights.size, 400);
  rows = list(1, 401);
  window.goToEnd();
  layOut(heights, Math.fround);
  let turns = 0;
  while (turns < 20 && window.advance()) {
    layOut(heights, Math.fround);
    turns += 1;
  }
  assert.ok(turns < 5, `${turns} turns`);
});

test("rows much taller than their guess do not take the reader away from the end", () => {
  rows = list(1, 400);
  const tall = () => 700;
  window.goToEnd();
  layOut(tall);
  for (let turn = 0; turn < 100 && window.advance(); turn += 1) layOut(tall);
  assert.equal(window.heights.size, 400);
  assert.equal(window.isFollowing(), true);
});

test("a list on its way to the end counts as being at the end", () => {
  window.goToEnd();
  assert.equal(window.isFollowing(), true);
  layOut();
  settle();
  assert.equal(window.isFollowing(), true);
  scroll.y -= 500;
  window.leaveAim();
  assert.equal(window.isFollowing(), false);
});

test("a turn of the wheel past the drawn rows asks for a new drawing, and a short one does not", () => {
  window.goToEnd();
  settle();
  let asked = 0;
  const host = { notify: () => (asked += 1) };
  scroll.y -= 20;
  window.followScroll(host);
  assert.equal(asked, 0);
  scroll.y -= 3000;
  window.followScroll(host);
  assert.equal(asked, 1);
});

test("a measured height does not depend on the zoom", () => {
  world.settings = { ...world.settings, zoom: 2 };
  window.measure(1, { height: 300 });
  world.settings = { ...world.settings, zoom: 1 };
  assert.equal(window.heightOf({ id: 1 }), 150);
});

test("the guess of a text grows with its lines", () => {
  assert.ok(heightOfText("a\nb\nc") > heightOfText("a"));
  assert.ok(heightOfText("a".repeat(900)) > heightOfText("a".repeat(90)));
});

const { Inbox } = await import(base + "inbox.js");
const timers = [];
const host = { ...cx, notify() {}, timer: { ...cx.timer, every: (time, run) => timers.push([time, run]) } };
const tick = () => timers.filter(([time]) => time < 1000).forEach(([, run]) => run(host));
const fullRows = (element) => (element.node.calls.some(([name, [id]]) => name === "id" && String(id).startsWith("place-")) ? [isFull(element)] : element.node.kids.filter((kid) => kid.node).flatMap(fullRows));

async function openRoom(count) {
  timers.length = 0;
  await query`insert into rooms (name) values ('team')`;
  await query`insert into room_members (room, bot) values ('team', 'writer')`;
  await query`
    with recursive numbers(id) as (select 1 union all select id + 1 from numbers where id < ${String(count)} + 0)
    insert into room_messages (id, room, sender, text, depth) select id, 'team', 'writer', 'Message ' || id, 0 from numbers`;
  Object.assign(world.shared, { "bots.view": "", "bots.rooms": { team: ["writer"] }, "bots.room": "team", "bots.selected": "#team" });
  const conversation = new Conversation();
  conversation.init(host);
  conversation.render(host);
  await finish();
  return conversation;
}

test("a long room draws only the messages near the end", async () => {
  const conversation = await openRoom(200);
  const drawn = conversation.render(host);
  const rows = fullRows(drawn);
  assert.equal(rows.length, 200);
  assert.ok(rows.filter(Boolean).length < 40, `${rows.filter(Boolean).length} drawn`);
  assert.ok(texts(drawn).includes("Message 200"));
  assert.ok(!texts(drawn).includes("Message 1"));
});

test("the list keeps what was drawn only when the whole screen is finished", async () => {
  const conversation = await openRoom(50);
  conversation.render(host);
  assert.equal(conversation.room.rows.shown.rows.length, 50);
  conversation.room.messages = conversation.room.messages.slice(1);
  const { notices } = conversation.room.found;
  conversation.room.found.notices = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => conversation.render(host));
  assert.equal(conversation.room.rows.shown.rows.length, 50);
  conversation.room.found.notices = notices;
  conversation.render(host);
  assert.equal(conversation.room.rows.shown.rows.length, 49);
});

test("a drawing that stops halfway is tried again by itself, and the draft stays", async () => {
  const conversation = await openRoom(5);
  conversation.room.message.type("not sent yet", host);
  const { timeline } = conversation.room;
  conversation.room.timeline = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => conversation.render(host));
  conversation.room.timeline = timeline;
  let asked = 0;
  host.notify = () => (asked += 1);
  tick();
  assert.equal(asked, 1);
  const drawn = conversation.render(host);
  await finish();
  assert.ok(texts(drawn).includes("Message 5"));
  assert.equal(conversation.room.message.value(), "not sent yet");
  assert.equal(readDraft(roomDraft("team")), "not sent yet");
  assert.equal(conversation.unfinished, false);
  assert.ok(conversation.room.rows.restsUntil > Date.now());
});

test("a first drawing that stops before it asks for the messages still opens the room with its saved draft", async () => {
  world.shared["bots.drafts"] = {};
  const conversation = await openRoom(5);
  conversation.room.message.type("saved", host);
  conversation.render(host);
  const again = new Conversation();
  timers.length = 0;
  again.init(host);
  const { spawn } = host;
  host.spawn = () => {
    throw new Error("interrupted");
  };
  assert.throws(() => again.render(host));
  host.spawn = spawn;
  tick();
  again.render(host);
  await finish();
  assert.equal(again.room.message.value(), "saved");
  assert.ok(texts(again.render(host)).includes("Message 5"));
});

test("the Inbox has an element after its last item, so that it can be asked to go to the end", async () => {
  const inbox = new Inbox();
  inbox.init(host, {});
  inbox.waiting.items = () => list(1, 60).map(({ id }) => ({ kind: "answer", id: `answer-${id}`, bot: { name: "writer", status: "offline" }, since: 0, answer: { id, room: "team", text: "hi" } }));
  const { kids } = find(inbox.render(host), "inbox-items").node;
  assert.equal(kids.length, 61);
  assert.ok(kids.filter(isFull).length < 20);
});
