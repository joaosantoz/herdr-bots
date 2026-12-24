import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUp, cx, prepare, settle as finish } from "./support/command.mjs";
const { world } = await import("herdr");
const { find, texts } = await import("gpui-kit");
const { v_flex } = await import("gpui-base");
const base = "../mods/bots/";
const { RowWindow, heightOfText } = await import(base + "row-window.js");
const { query } = await import(base + "database.js");
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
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
  const state = { y: 0, height: 0, view: viewport, asked: [] };
  return Object.assign(state, {
    offset: () => ({ y: state.y }),
    viewport_size: () => ({ height: state.view }),
    content_size: () => ({ height: state.height }),
    scroll_to_item: (index) => state.asked.push(index),
  });
}

function reveal(place) {
  if (!place) return 0;
  if (place.start < scroll.y) return place.start;
  return Math.max(scroll.y, place.end - scroll.view);
}

const holdIn = ({ start }) => ({ start: start + window.into, end: start + window.into + scroll.view });

function idsOf(part) {
  const next = window.next.groups.flat().find(({ first }) => first > part.first)?.first ?? rows.length;
  return rows.slice(part.first, next).map((row) => row.id);
}

function rowsIn({ ids, start, end, full }) {
  let top = start;
  return ids.map((id) => {
    const bottom = full ? end : top + window.next.fixed.get(id);
    const place = { id, start: top, end: bottom, full };
    top = bottom + window.next.gap;
    return place;
  });
}

const elementsOf = ([above, _hold, asked, below]) => [above.node.kids, window.next.groups[1].length ? [asked] : [], below.node.kids];

function layOut(heights = () => real, rounded = (value) => value, tell = (told) => told()) {
  window.choose(rows);
  window.finish();
  let end = 0;
  const groups = elementsOf(window.draw(() => "content", v_flex())).map((elements, group) => elements.map((element, index) => {
    const part = window.next.groups[group][index];
    const inner = element.node.kids[0];
    const { id } = rows[part.first];
    const height = heights({ id });
    if (inner && window.heights.get(id) !== height) tell(() => callOf(inner, "on_size_change")[0]({ width: 700, height }, cx));
    const shown = callOf(element, "h")?.[0] ?? height;
    const start = rounded(end + callOf(element, "mt")[0]);
    end = rounded(start + shown);
    return { ids: idsOf(part), start, end: start + shown, full: Boolean(inner) };
  }));
  const ending = rounded(end + window.next.gap);
  scroll.height = Math.max(scroll.view, end);
  const asked = scroll.asked.splice(0).at(-1);
  if (asked !== undefined) scroll.y = reveal({ 1: window.into === null ? null : holdIn(groups[1][0]), 2: groups[1][0], 4: { start: ending, end: ending + 1 } }[asked]);
  scroll.y = Math.min(scroll.y, scroll.height - scroll.view);
  return groups.flat().flatMap(rowsIn);
}

const onScreen = (places) => places.filter((place) => place.end > scroll.y && place.start < scroll.y + scroll.view);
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

const elementsDrawn = () => elementsOf(window.draw(() => "content", v_flex())).flat();

test("what is out of the screen is one empty space above and one below, however long the list is", () => {
  rows = list(1, 10000);
  settle();
  window.goTo(5000);
  settle();
  window.stopMeasuring();
  layOut();
  const elements = elementsDrawn();
  assert.deepEqual([isFull(elements[0]), isFull(elements.at(-1)), elements.filter((element) => !isFull(element)).length], [false, false, 2]);
  assert.ok(elements.length < 25, `${elements.length} elements`);
});

test("the content of each row has its own id, so that Herdr tells its height also when it takes the position of another row", () => {
  window.goToEnd();
  layOut();
  const contents = elementsDrawn().filter(isFull).map((element) => element.node.kids[0]);
  const ids = contents.map((content) => callOf(content, "id")?.[0]);
  assert.ok(ids.length > 5 && ids.every(Boolean));
  assert.equal(new Set(ids).size, ids.length);
});

test("an empty space uses the measured heights, and a guess only for a row that never appeared", () => {
  rows = list(1, 100);
  [40, 70, 90].forEach((height, index) => window.measure(index + 1, { height }));
  window.goToEnd();
  window.choose(rows);
  const [above] = elementsDrawn();
  const count = idsOf(window.next.groups[0][0]).length;
  assert.ok(count > 50);
  assert.equal(callOf(above, "h")[0], 40 + 70 + 90 + (count - 3) * guess + (count - 1) * gap);
});

for (const [where, ask, from] of [["the end", () => window.goToEnd(), 50], ["a found row", () => window.goTo(49), 200]]) {
  for (const wheel of [0, -30]) {
    test(`a request for ${where} that Herdr serves one drawing late still reaches it${wheel ? ", also after a turn of the wheel" : ""}`, () => {
      window.goTo(from - 1);
      settle();
      ask();
      window.choose(rows);
      window.finish();
      const late = scroll.asked.splice(0);
      if (wheel) {
        scroll.y += wheel;
        window.followScroll(cx);
      }
      if (!wheel) window.advance();
      window.choose(rows);
      window.finish();
      scroll.asked = late;
      const { choose } = window;
      window.choose = () => {};
      layOut();
      window.choose = choose;
      const target = where === "the end" ? 200 : 50;
      assert.ok(onScreen(settle()).some((place) => place.id === target));
    });
  }
}

for (const zoom of [1.1, 1.25]) {
  for (const space of [14, 18]) {
    test(`with a zoom of ${zoom} and ${space} px between rows, the text doesn't move while the rows above are measured`, () => {
      world.settings = { ...world.settings, zoom };
      window = new RowWindow(scroll, () => guess, { gap: space, top: 12, followsEnd: true });
      const rounded = (value) => Math.round(value * zoom) / zoom;
      const height = () => rounded(real);
      const tell = (told) => told();
      const draw = () => layOut(height, rounded, tell);
      window.measure = (id, size) => window.heights.set(id, size.height);
      window.goToEnd();
      draw();
      window.advance();
      draw();
      scroll.y -= 300;
      window.followScroll(cx);
      const [first] = onScreen(draw());
      const top = topOf(draw(), first.id);
      for (let turn = 0; turn < 60 && window.advance(); turn += 1) assert.ok(Math.abs(topOf(draw(), first.id) - top) <= 0.51 / zoom, `turn ${turn}`);
      world.settings = { ...world.settings, zoom: 1 };
    });
  }
}

for (const zoom of [0.9, 1.1, 1.25]) {
  for (const space of [14, 18]) {
    test(`changing the zoom to ${zoom} with ${space} px between rows keeps the text being read in its place`, () => {
      const rounded = (value) => Math.round(value * world.settings.zoom) / world.settings.zoom;
      const draw = () => layOut(() => rounded(real), rounded);
      world.settings = { ...world.settings, zoom: 1 };
      window = new RowWindow(scroll, () => guess, { gap: space, top: 12, followsEnd: true });
      window.measure = (id, size) => window.heights.set(id, size.height);
      window.goToEnd();
      draw();
      for (let turn = 0; turn < 60 && window.advance(); turn += 1) draw();
      scroll.y -= 900;
      window.followScroll(cx);
      const [first] = onScreen(draw());
      const top = topOf(draw(), first.id);
      world.settings = { ...world.settings, zoom };
      const moved = Math.abs(topOf(draw(), first.id) - top);
      world.settings = { ...world.settings, zoom: 1 };
      assert.ok(moved <= 1, `${moved} px`);
    });
  }
}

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
  assert.deepEqual(scroll.asked, [2]);
  assert.deepEqual(idsOf(window.next.groups[1][0]), [50]);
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
  assert.deepEqual(scroll.asked, [4]);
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

const settleLate = (heights) => {
  let told = [];
  const tellLater = (tell) => told.push(tell);
  let places = layOut(heights, undefined, tellLater);
  for (let turn = 0; turn < 100; turn += 1) {
    const isMoving = window.advance();
    const late = told;
    told = [];
    late.forEach((tell) => tell());
    if (!isMoving && !late.length) return places;
    places = layOut(heights, undefined, tellLater);
  }
  assert.fail("the list never rests");
};

for (const [name, height] of [["twice", guess * 2], ["a quarter of", guess / 4]]) {
  test(`with rows ${name} their guess, told only after the drawing, the list opens, grows and returns at its end`, () => {
    window.goToEnd();
    settleLate(() => height);
    assert.equal(scroll.y, scroll.height - viewport);
    assert.equal(window.isFollowing(), true);
    rows = list(1, 201);
    window.goToEnd();
    settleLate(() => height);
    assert.equal(scroll.y, scroll.height - viewport);
    scroll.y -= 3000;
    window.followScroll(cx);
    settleLate(() => height);
    assert.equal(window.isFollowing(), false);
    window.goToEnd();
    settleLate(() => height);
    assert.equal(scroll.y, scroll.height - viewport);
  });

  test(`with rows ${name} their guess, told only after the drawing, the row that was searched is on the screen`, () => {
    window.goToEnd();
    settleLate(() => height);
    window.goTo(49);
    assert.ok(onScreen(settleLate(() => height)).some((place) => place.id === 50));
  });
}

test("rows that change their height after the list rests take it back to its end, until the reader scrolls", () => {
  window.goToEnd();
  settle();
  layOut(() => real * 2);
  assert.ok(scroll.y < scroll.height - viewport);
  assert.equal(window.isFollowing(), true);
  settleLate(() => real * 2);
  assert.equal(scroll.y, scroll.height - viewport);
  scroll.y -= 500;
  window.followScroll(cx);
  const place = scroll.y;
  layOut(() => real * 3);
  window.advance();
  assert.equal(window.isFollowing(), false);
  assert.ok(scroll.asked.length === 0 && scroll.y >= place - 500);
});

test("a searched row pushed off the screen by the rows around it comes back", () => {
  const grown = (row) => (row.id >= 45 && row.id < 50 ? 900 : real);
  settle();
  window.goTo(49);
  assert.ok(onScreen(settle()).some((place) => place.id === 50));
  assert.ok(!onScreen(layOut(grown)).some((place) => place.id === 50));
  assert.ok(onScreen(settleLate(grown)).some((place) => place.id === 50));
});

test("a searched row without height lets the screen rest", () => {
  const heights = (row) => (row.id === 50 ? 0 : real);
  settleLate(heights);
  window.goTo(49);
  settleLate(heights);
  assert.equal(window.aim, null);
});

const sizes = { "in one step": [3000, viewport], "little by little": [900, 1400, 2200, 3000, 2200, 1400, 900, viewport] };
const lists = { "the chat and the room": true, "the Inbox": false };
const rowHeights = { "taller than": real, "shorter than": guess / 2, "as tall as": guess };

function resize(steps, heights) {
  steps.forEach((height) => {
    scroll.view = height;
    layOut(heights);
    let turns = 0;
    while (turns < 60 && window.advance()) {
      layOut(heights);
      turns += 1;
    }
    assert.ok(turns < 60, `the list doesn't rest at ${height}`);
  });
  return layOut(heights);
}

for (const [where, followsEnd] of Object.entries(lists)) {
  for (const [how, steps] of Object.entries(sizes)) {
    for (const [size, height] of Object.entries(rowHeights)) {
      const open = () => {
        rows = list(1, 16);
        window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd });
      };
      const heights = () => height;

      test(`${where}, with rows ${size} their guess: who scrolled to the end is there after the window fits everything and shrinks ${how}`, () => {
        open();
        resize([viewport], heights);
        scroll.y = scroll.height - viewport;
        window.followScroll(cx);
        resize([viewport, ...steps], heights);
        assert.equal(scroll.y, scroll.height - viewport);
      });

      test(`${where}, with rows ${size} their guess: who scrolled up is on the same row after the window fits everything and shrinks ${how}`, () => {
        open();
        window.goToEnd();
        resize([viewport], heights);
        const { lead } = window.shown;
        scroll.y = lead + Math.round((scroll.height - lead - viewport) * 0.8);
        window.followScroll(cx);
        const middle = resize([viewport], heights).find((place) => place.end > scroll.y + viewport / 2);
        const later = resize([...steps, ...steps], heights);
        assert.ok(onScreen(later).some((place) => place.id === middle.id));
        assert.equal(window.isFollowing(), false);
      });
    }
  }
}

test("the Inbox goes back to its end after a resize, but an item that arrives later doesn't move it", () => {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12 });
  resize([viewport]);
  scroll.y = scroll.height - viewport;
  window.followScroll(cx);
  resize([viewport, 3000, viewport]);
  const { y } = scroll;
  assert.equal(y, scroll.height - viewport);
  rows = list(1, 18);
  resize([viewport]);
  assert.equal(scroll.y, y);
});

for (const [when, before, after] of [["while everything fits", [viewport, 3000], [3000]], ["between two resizes", [viewport, viewport + 50], [viewport + 50, viewport + 30]]]) {
  test(`items that arrive ${when} don't take the Inbox to its end`, () => {
    rows = list(1, 16);
    window = new RowWindow(scroll, () => guess, { gap, top: 12 });
    resize([viewport]);
    scroll.y = scroll.height - viewport;
    window.followScroll(cx);
    resize(before);
    rows = list(1, 22);
    const places = resize(after);
    assert.ok(scroll.y + scroll.view < scroll.height - real);
    assert.ok(onScreen(places).some((place) => place.id === 16));
  });
}

for (const at of [viewport, 3000]) {
  test(`a chat at its end stays there after a row is opened and closed at ${at} and the window changes`, () => {
    rows = list(1, 16);
    window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
    window.goToEnd();
    resize([viewport, at]);
    window.holdStill();
    resize([at, 3000, viewport]);
    assert.equal(scroll.y, scroll.height - viewport);
  });
}

test("the message being read is on the screen after any resize", () => {
  for (const start of [300, 700, 1100, 1500, 1960]) {
    for (const grown of [900, 1100, 1700, 3000]) {
      rows = list(1, 16);
      scroll = fakeScroll();
      window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
      window.goToEnd();
      resize([viewport]);
      scroll.y = window.shown.lead + start;
      window.followScroll(cx);
      const middle = resize([viewport]).find((place) => place.end > scroll.y + viewport / 2);
      const { start: top, end } = resize([grown, viewport]).find((place) => place.id === middle.id);
      assert.ok(Math.min(end, scroll.y + viewport) - Math.max(top, scroll.y) >= real / 4 - 1, `${start} ${grown}`);
    }
  }
});

function readFrom(start, heights = () => real) {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goToEnd();
  resize([viewport], heights);
  scroll.y = window.shown.lead + start;
  window.followScroll(cx);
  return resize([viewport], heights).find((place) => place.end > scroll.y + viewport / 2);
}

test("who opens a row while reading above keeps the same message through many sizes", () => {
  const middle = readFrom(1100);
  window.holdStill();
  resize([viewport]);
  const { start, end } = resize([1100, 3000, 900, viewport, 3000, 700, viewport]).find((place) => place.id === middle.id);
  assert.ok(Math.min(end, scroll.y + viewport) - Math.max(start, scroll.y) >= real / 4 - 1);
});

test("who reads in the middle of a message taller than the window doesn't move when it changes a little", () => {
  const heights = (row) => (row.id === 5 ? 3000 : real);
  const middle = readFrom(1800, heights);
  assert.equal(middle.id, 5);
  const { y } = scroll;
  resize([viewport + 50, viewport], heights);
  assert.equal(scroll.y, y);
});

test("a message field that grows to eight lines doesn't move the text being read, from any position", () => {
  const lines = Array.from({ length: 7 }, (_item, index) => viewport - 22 * (index + 1));
  for (const height of [560, 900, 2000]) {
    for (let start = 4 * height; start < 5 * height; start += 37) {
      readFrom(start, () => height);
      const { y } = scroll;
      resize([...lines, viewport], () => height);
      assert.equal(scroll.y, y, `${height} from ${start}`);
    }
  }
});

for (const count of [3, 16]) {
  test(`with ${count} items and a last one taller than the window, the Inbox stays at its end, or inside that item`, () => {
    const heights = (row) => (row.id === count ? 900 : real);
    const open = (above) => {
      rows = list(1, count);
      window = new RowWindow(scroll, () => guess, { gap, top: 12 });
      resize([viewport], heights);
      scroll.y = scroll.height - viewport - above;
      window.followScroll(cx);
      resize([viewport], heights);
    };
    for (const size of [viewport - 20, viewport + 20]) {
      open(0);
      resize([size], heights);
      assert.equal(scroll.y, scroll.height - scroll.view);
      open(80);
      const { y } = scroll;
      resize([size], heights);
      assert.equal(scroll.y, y);
    }
  });
}

test("a turn of the wheel right before a resize counts, from the end and after a search", () => {
  readFrom(5000);
  scroll.y -= 900;
  window.followScroll(cx);
  const { y } = scroll;
  resize([viewport + 50]);
  assert.deepEqual([scroll.y, window.isFollowing()], [y, false]);

  rows = list(1, 200);
  window.goTo(10);
  resize([viewport]);
  scroll.y += 30;
  window.followScroll(cx);
  const places = resize([viewport + 50]);
  assert.ok(onScreen(places).some((place) => place.id === 11));
});

test("a turn of the wheel right before everything fits doesn't lose the end", () => {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goToEnd();
  resize([viewport]);
  window.followScroll(cx);
  resize([3000, viewport]);
  assert.equal(scroll.y, scroll.height - viewport);
});

test("who reads above and turns the wheel right before everything fits is still on the same message", () => {
  const middle = readFrom(1100);
  scroll.y += 20;
  window.followScroll(cx);
  const places = resize([3000, viewport]);
  assert.ok(onScreen(places).some((place) => place.id === middle.id));
  assert.equal(window.isFollowing(), false);
});

test("the Inbox stays at its end when the window gets a little smaller", () => {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12 });
  resize([viewport]);
  scroll.y = scroll.height - viewport;
  window.followScroll(cx);
  resize([viewport, viewport - 50]);
  assert.equal(scroll.y, scroll.height - scroll.view);
});

for (const [when, sizes] of [["after a resize", [viewport, viewport + 50]], ["while everything fits", [viewport, 3000]]]) {
  test(`the Inbox stays at its end when its last item leaves ${when}`, () => {
    rows = list(1, 16);
    window = new RowWindow(scroll, () => guess, { gap, top: 12 });
    resize([viewport]);
    scroll.y = scroll.height - viewport;
    window.followScroll(cx);
    resize(sizes);
    rows = list(1, 15);
    resize([scroll.view, 3000, viewport]);
    assert.equal(scroll.y, scroll.height - viewport);
  });
}

for (const [who, press] of Object.entries({ "": () => {}, ", also after a row is opened": () => window.holdStill() })) {
  test(`when the message being read leaves, the next one takes its place${who}`, () => {
    const middle = readFrom(1100);
    press();
    resize([viewport, 1500]);
    rows = rows.filter((row) => row.id !== middle.id);
    const places = resize([1500, 3000, viewport]);
    assert.ok(onScreen(places).some((place) => place.id === middle.id + 1));
  });
}

for (const [what, sizes, height] of [["the window shrinks a lot and grows back", [300, viewport], real], ["seven lines are typed and sent", [458, 436, 414, 392, 370, 348, 326, 480], 700]]) {
  test(`who scrolled up a little doesn't follow the end again after ${what}, until the wheel takes them there`, () => {
    const full = sizes.at(-1);
    for (let above = 26; above < 26 + height; above += 17) {
      rows = list(1, 16);
      scroll = fakeScroll();
      window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
      window.goToEnd();
      resize([full], () => height);
      scroll.y -= above;
      window.followScroll(cx);
      resize([full, ...sizes], () => height);
      assert.equal(window.isFollowing(), false, `${above} px above the end`);
      scroll.y = scroll.height - full;
      window.followScroll(cx);
      resize([full], () => height);
      assert.equal(window.isFollowing(), true);
    }
  });
}

test("a list that fits and was never moved counts as being at its end", () => {
  rows = list(1, 2);
  settle();
  assert.equal(window.isFollowing(), true);
});

test("a search that lands on the last row still counts as being at the end", () => {
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goTo(199);
  settle();
  assert.deepEqual([window.kept, window.isFollowing()], [200, true]);
});

test("a searched row that is partly on the screen isn't moved", () => {
  window.goTo(100);
  settle();
  scroll.y = window.place(rows)[100].start + window.shown.lead + 40;
  settle();
  const { y } = scroll;
  settle();
  assert.equal(scroll.y, y);
  assert.equal(y, window.place(rows)[100].start + window.shown.lead + 40);
});

test("a list that was never scrolled stays at its start after the window grows and shrinks", () => {
  rows = list(1, 16);
  resize([viewport, 900, 3000, viewport]);
  assert.equal(scroll.y, 0);
});

test("a turn of the wheel while everything fits doesn't free the end", () => {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goToEnd();
  resize([viewport, 3000]);
  window.followScroll(cx);
  resize([3000, viewport]);
  assert.equal(scroll.y, scroll.height - viewport);
});

test("a turn of the wheel in a list that fits doesn't send it to its end when the window shrinks", () => {
  rows = list(1, 16);
  resize([3000]);
  window.followScroll(cx);
  resize([3000, viewport]);
  assert.equal(scroll.y, 0);
});

test("a row opened by the reader lets go of the place that was remembered", () => {
  rows = list(1, 16);
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  resize([viewport]);
  scroll.y = scroll.height - viewport;
  window.followScroll(cx);
  resize([viewport]);
  window.holdStill();
  const heights = (row) => (row.id === 16 ? 1500 : real);
  const { y } = scroll;
  resize([viewport, viewport + 50], heights);
  assert.equal(scroll.y, y);
});

for (const [when, change] of Object.entries({
  "before the list is drawn again": () => (scroll.y = Math.max(0, Math.min(scroll.y, scroll.height - scroll.view))),
  "after the list is drawn twice": () => [layOut(), layOut()],
})) {
  for (const grown of [2600, 3000]) test(`the place of the reader is kept when a window of ${grown} is seen ${when}`, () => {
    rows = list(1, 16);
    window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
    window.goToEnd();
    resize([viewport]);
    const { lead } = window.shown;
    scroll.y = lead + 1000;
    window.followScroll(cx);
    const middle = resize([viewport]).find((place) => place.end > scroll.y + viewport / 2);
    scroll.view = grown;
    change();
    window.advance();
    const later = resize([grown, viewport]);
    assert.ok(onScreen(later).some((place) => place.id === middle.id));
    assert.equal(window.isFollowing(), false);
  });
}

test("with a zoom, the guess of a row is a whole number of pixels", () => {
  world.settings = { ...world.settings, zoom: 1.25 };
  window = new RowWindow(scroll, () => 62);
  window.choose(rows);
  const zoomed = window.heightOf({ id: 1 }) * 1.25;
  world.settings = { ...world.settings, zoom: 1 };
  window.choose(rows);
  assert.deepEqual([zoomed, window.heightOf({ id: 1 })], [78, 62]);
});

for (const [how, steps] of Object.entries(sizes)) {
  test(`a list just opened at its end still follows it after the window fits everything and shrinks ${how}`, () => {
    rows = list(1, 16);
    window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
    window.goToEnd();
    resize([viewport, ...steps]);
    assert.deepEqual([scroll.y, window.isFollowing()], [scroll.height - viewport, true]);
  });
}

test("a list much longer than the usual one rests at its end with less precision and a zoom", () => {
  rows = list(1, 900);
  const heights = () => 160.46;
  window.goToEnd();
  layOut(heights, Math.fround);
  let turns = 0;
  while (turns < 200 && window.advance()) {
    layOut(heights, Math.fround);
    turns += 1;
  }
  assert.ok(turns < 200, "the list never rests");
  assert.equal(window.isFollowing(), true);
});

test("the end is kept when the same heights come and go", () => {
  const last = (height) => (row) => (row.id === 200 ? height : real);
  window.goToEnd();
  settle();
  for (const height of [500, 160, 500, 160, 500]) {
    settleLate(last(height));
    assert.equal(scroll.y, scroll.height - viewport, `last row of ${height}`);
  }
});

test("a small move that Herdr makes by itself, as it does with a zoom, does not free the end", () => {
  window.goToEnd();
  settle();
  scroll.y -= 1.6;
  layOut(() => real * 2);
  settleLate(() => real * 2);
  assert.equal(scroll.y, scroll.height - viewport);
});

test("a list that stopped a little before its end goes all the way, once", () => {
  window.goToEnd();
  settle();
  scroll.y -= 12;
  assert.equal(window.advance(), true);
  settle();
  assert.equal(scroll.y, scroll.height - viewport);
  scroll.y -= 12;
  window.advance();
  window.choose(rows);
  window.finish();
  scroll.asked = [];
  assert.equal(window.advance(), false);
});

test("a reader who scrolls back to the end follows it again", () => {
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goToEnd();
  settle();
  scroll.y -= 500;
  window.followScroll(cx);
  settle();
  assert.equal(window.isFollowing(), false);
  scroll.y = scroll.height - viewport;
  window.followScroll(cx);
  settle();
  settleLate(() => real * 2);
  assert.equal(scroll.y, scroll.height - viewport);
});

test("a list that never asked for its end stays at its start when rows arrive", () => {
  rows = [];
  settle();
  rows = list(1, 3);
  settle();
  window.followScroll(cx);
  settle();
  rows = list(1, 12);
  settle();
  assert.equal(scroll.y, 0);
});

test("a row that the reader opens at the end keeps its beginning on the screen", () => {
  const opened = (row) => (row.id === 200 ? 1500 : real);
  window = new RowWindow(scroll, () => guess, { gap, top: 12, followsEnd: true });
  window.goToEnd();
  const top = topOf(settle(), 200);
  window.leaveAim();
  assert.equal(window.advance(), false);
  assert.equal(topOf(settleLate(opened), 200), top);
});

test("a row opened while the list goes to its end does not send it to the start", () => {
  rows = list(1, 8);
  settle();
  window.goToEnd();
  window.next = { ...window.next, lead: 1000000 };
  window.finish();
  window.holdStill();
  assert.equal(window.aim, Infinity);
});

test("the chat and the room follow their end, the Inbox doesn't, and opening a row of the chat lets go of it", () => {
  const screens = [new BotsChat(), new RoomChat(), new Inbox()];
  screens.forEach((screen) => screen.init(host, {}));
  assert.deepEqual(screens.map((screen) => screen.rows.followsEnd), [true, true, false]);
  const [chat] = screens;
  chat.rows.kept = Infinity;
  chat.toggle("step", host);
  assert.equal(chat.rows.kept, null);
});

test("the list returns to its end at once, without waiting for the rows above to be measured", () => {
  window.goToEnd();
  layOut();
  window.advance();
  const taller = (row) => (row.id === 200 ? 700 : real);
  layOut(taller);
  assert.ok(scroll.y < scroll.height - viewport);
  window.advance();
  layOut(taller);
  assert.ok(window.heights.size < 100);
  assert.equal(scroll.y, scroll.height - viewport);
});

test("the end of 900 rows is reached when each one is rounded in the same direction", () => {
  const heights = () => 160.03;
  rows = list(1, 900);
  rows.forEach((row) => window.heights.set(row.id, 160.03));
  window.goToEnd();
  layOut(heights, Math.fround);
  let turns = 0;
  while (turns < 20 && window.advance()) {
    layOut(heights, Math.fround);
    turns += 1;
  }
  assert.ok(turns < 5, `${turns} turns`);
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
  assert.ok(rows.length > 5 && rows.length < 40, `${rows.length} drawn`);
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
  assert.equal(kids.length, 5);
  assert.ok(!isFull(kids[4]));
  assert.ok(kids[0].node.kids.length < 20);
});

for (const [where, from, wheel] of [["at the very start", 0, 0], ["a little below the start", 0, 130], ["in the middle", 60, 0]]) {
  for (const count of [3, 40, 200]) {
    test(`${count} older rows come in above without moving the text, ${where}`, () => {
      rows = list(1, 120);
      window.goTo(from);
      settle();
      window.followScroll(cx);
      scroll.y += wheel;
      const before = settle();
      const [seen] = onScreen(before);
      const top = topOf(before, seen.id);
      rows = [...list(-count + 1, 0), ...rows];
      window.keepPlace();
      for (let turn = 0; turn < 30; turn += 1) {
        const places = layOut();
        assert.ok(Math.abs(topOf(places, seen.id) - top) <= 1, `turn ${turn}: from ${top} to ${topOf(places, seen.id)}`);
        window.advance();
      }
      assert.equal(window.aim, null);
    });
  }
}

test("rows that come in above without being asked to keep the place still show at the start", () => {
  rows = list(1, 120);
  window.goTo(0);
  settle();
  rows = [...list(-3, 0), ...rows];
  assert.ok(onScreen(settle())[0].id < 1);
});

for (const [where, ask] of [["the end", () => window.goToEnd()], ["a row", () => window.goTo(150)]]) {
  test(`a request for ${where} that Herdr never serves stops asking for drawings`, () => {
    window.goTo(0);
    settle();
    ask();
    scroll.scroll_to_item = () => {};
    let drawings = 0;
    do {
      layOut();
      drawings += 1;
    } while (window.advance() && drawings < 500);
    assert.ok(drawings < 100, `${drawings} drawings`);
  });
}
