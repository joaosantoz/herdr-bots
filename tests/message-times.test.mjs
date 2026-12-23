import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cx, prepare } from "./support/command.mjs";
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { heightOfText } = await import(base + "row-window.js");
const { dayOf, readBot } = await import(base + "team.js");

const at = (daysAgo, hours, minutes) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);
  return date;
};
const item = (kind, id, time) => ({ kind, id, time: time.toISOString(), text: id, state: "waiting" });
const isTime = (text) => /^\d\d:\d\d$/.test(text);
let chat;
const drawn = (items) => items.flatMap((message, index) => texts(chat.row(readBot("writer"), message, items[index - 1])));

beforeEach(async () => {
  await prepare();
  chat = new BotsChat();
  chat.init({ ...cx, notify() {} }, null);
});

test("messages one minute apart each show their time, below one line of the day", () => {
  const shown = drawn([item("mine", "a", at(0, 9, 5)), item("reply", "b", at(0, 9, 6)), item("pending", "c", at(0, 9, 7))]);
  assert.deepEqual(shown.filter(isTime), ["09:05", "09:06", "09:07"]);
  assert.deepEqual(shown.filter((text) => text === "Today"), ["Today"]);
});

test("a message from yesterday shows its hour below the line of its day, and today starts another line", () => {
  const shown = drawn([item("mine", "a", at(1, 23, 59)), item("reply", "b", at(0, 0, 1))]).filter((text) => isTime(text) || ["Yesterday", "Today"].includes(text));
  assert.deepEqual(shown, ["Yesterday", "23:59", "Today", "00:01"]);
});

test("an old message shows its date in the line, and the tooltip shows the full date and time", () => {
  const time = new Date(2024, 11, 20, 14, 5);
  const row = chat.row(readBot("writer"), item("reply", "a", time), null);
  assert.ok(texts(row).includes("Dec 20"));
  assert.deepEqual(find(row, "time-a").node.calls.find(([name]) => name === "tooltip")[1], ["Friday, Dec 20, 2024, 14:05"]);
});

const long = (kind) => Array.from({ length: 300 }, (_, index) => {
  const time = at(1, 12, 0);
  time.setMinutes(time.getMinutes() + index * 4);
  return { ...item(kind, `m${index}`, time), sender: "" };
});
const drawnRows = (timeline, items) => items.map((message) => [message, find(timeline, `place-${message.id}`)]).filter(([, row]) => row.node.kids.length > 0);
const lists = {
  conversation: (items) => {
    chat.items = items;
    chat.rows.clear();
    return { rows: chat.rows, draw: () => chat.timeline(readBot("writer")) };
  },
  room: (items) => {
    const room = new RoomChat();
    room.init({ ...cx, notify() {} });
    room.messages = items;
    return { rows: room.rows, draw: () => room.timeline([]) };
  },
};

for (const [place, build] of Object.entries(lists)) {
  test(`a long ${place} that draws only the rows near the screen shows the right time in each one, and the day only where it starts`, () => {
    const items = long("mine");
    const { rows, draw } = build(items);
    const firstOfToday = items.findIndex(({ time }) => new Date(time).getDate() !== new Date(items[0].time).getDate());
    for (const target of [0, 40, firstOfToday, 299]) {
      rows.goTo(target);
      const shown = drawnRows(draw(), items);
      assert.ok(shown.length > 0 && shown.length < 60 && shown.some(([message]) => message === items[target]));
      shown.forEach(([message, row]) => {
        const words = texts(row).filter((text) => isTime(text) || ["Today", "Yesterday"].includes(text));
        const date = new Date(message.time);
        const clock = [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
        const day = { 0: ["Yesterday"], [firstOfToday]: ["Today"] }[items.indexOf(message)] ?? [];
        assert.deepEqual(words, [...day, clock]);
      });
    }
  });

  test(`the guessed height of a row of the ${place} counts its time and the line of the day`, () => {
    const items = [item("mine", "a", at(1, 9, 0)), item("mine", "b", at(1, 9, 1)), item("mine", "c", at(0, 9, 0))].map((message) => ({ ...message, sender: "", text: "Hi" }));
    const { rows } = build(items);
    const [first, second, third] = rows.place(items).map(({ height }) => height);
    assert.deepEqual([first - second, third - second, second - heightOfText("Hi")], [31, 31, 21]);
  });
}

for (const [now, time, day] of [
  ["2026-11-02T12:00:00", "2026-11-01T00:30:00", "Yesterday"],
  ["2026-03-09T12:00:00", "2026-03-08T23:30:00", "Yesterday"],
  ["2026-03-09T12:00:00", "2026-03-07T23:30:00", "Saturday"],
]) {
  test(`on a day after the clocks change, ${time} is ${day}`, (context) => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    context.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
    context.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
    assert.equal(dayOf(new Date(time).toISOString()), day);
  });
}

test("a message between bots shows its hour also on another day", () => {
  assert.ok(drawn([{ ...item("message", "a", at(1, 8, 30)), from: "planner", to: "writer" }]).includes("08:30"));
});

test("the messages of a room show their time and the line of the day", () => {
  const room = new RoomChat();
  room.init({ ...cx, notify() {} });
  const messages = [{ id: 1, sender: "", text: "Hi", time: at(1, 10, 0).toISOString() }, { id: 2, sender: "writer", text: "Hello", time: at(1, 10, 1).toISOString() }];
  const shown = messages.flatMap((message, index) => texts(room.row(message, messages[index - 1])));
  assert.deepEqual(shown.filter((text) => isTime(text) || text === "Yesterday"), ["Yesterday", "10:00", "10:01"]);
});
