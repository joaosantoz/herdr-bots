import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cx, prepare } from "./support/command.mjs";
const { find, texts } = await import("gpui-kit");
const base = "../mods/bots/";
const { BotsChat } = await import(base + "chat.js");
const { RoomChat } = await import(base + "room.js");
const { readBot } = await import(base + "team.js");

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
