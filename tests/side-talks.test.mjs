import assert from "node:assert/strict";
import { mkdirSync, rmSync, utimesSync, writeFileSync, appendFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import "./support/register.mjs";

const { world } = await import("herdr");
const base = "../mods/bots/";
const { projectFolder, readAgent, readTranscript } = await import(base + "transcript.js");
const { findSaved, placeOf } = await import(base + "saved.js");

let bot;
let number = 0;

beforeEach(() => {
  number += 1;
  rmSync(world.home, { recursive: true, force: true });
  bot = { name: "writer", folder: `${world.home}/botz/writer-${number}`, address: null };
  mkdirSync(bot.folder, { recursive: true });
  mkdirSync(projectFolder(bot.folder), { recursive: true });
});

const line = (id, text, entrypoint) => `${JSON.stringify({ type: "user", uuid: id, timestamp: new Date(Date.now() + 1000).toISOString(), cwd: bot.folder, ...(entrypoint && { entrypoint }), message: { content: text } })}\n`;

function conversation(name, entrypoint, secondsAgo = 0) {
  const path = `${projectFolder(bot.folder)}/${name}.jsonl`;
  writeFileSync(path, line(name, `zebra from ${name}`, entrypoint));
  const time = Date.now() / 1000 - secondsAgo;
  utimesSync(path, time, time);
  return path;
}

const texts = (items) => items.filter((item) => item.kind === "mine").map((item) => item.text).toSorted();
const chat = async () => texts(await readTranscript(bot, 60));
const searched = async () => texts(await findSaved(bot.folder, ["zebra"]));

test("a conversation opened with claude -p is not in the chat or the search", async () => {
  conversation("typed", "cli", 60);
  conversation("side", "sdk-cli");
  assert.deepEqual(await chat(), ["zebra from typed"]);
  assert.deepEqual(await searched(), ["zebra from typed"]);
  assert.deepEqual(texts(await readAgent("claude", bot, 60)), ["zebra from typed"]);
});

test("a conversation without the field, or with an unknown value, still shows", async () => {
  conversation("old", null);
  conversation("new", "something-else");
  assert.deepEqual(await chat(), ["zebra from new", "zebra from old"]);
  assert.deepEqual(await searched(), ["zebra from new", "zebra from old"]);
});

test("a side conversation that the user goes on with shows", async () => {
  const path = conversation("side", "sdk-cli");
  assert.deepEqual(await chat(), []);
  appendFileSync(path, line("later", "zebra later", "cli"));
  assert.deepEqual(await chat(), ["zebra from side", "zebra later"]);
});

test("a conversation is not read again once it is known to show", async () => {
  conversation("typed", "cli");
  await chat();
  const ran = [];
  world.programs = ran;
  await chat();
  world.programs = null;
  assert.equal(ran.filter((args) => args.some((arg) => String(arg).includes("entrypoint"))).length, 0);
});

test("conversations that the app started for a card and a room still show", async () => {
  conversation("card", "cli", 60);
  writeFileSync(`${projectFolder(bot.folder)}/card.jsonl`, line("card", "[task #3] Fix the zebra", "cli"));
  writeFileSync(`${projectFolder(bot.folder)}/room.jsonl`, line("room", "[room team #1] zebra?", "cli"));
  conversation("side", "sdk-cli");
  assert.deepEqual((await readTranscript(bot, 60)).map((item) => item.title).toSorted(), ["Message from the room team", "Received the task Fix the zebra"]);
});

test("many side matches don't push what the user wrote out of the search", async () => {
  conversation("typed", "cli", 60);
  writeFileSync(`${projectFolder(bot.folder)}/side.jsonl`, Array.from({ length: 50 }, (_, index) => line(`side-${index}`, "zebra again", "sdk-cli")).join(""));
  assert.deepEqual(await searched(), ["zebra from typed"]);
});

test("opening an item that is in no file never leads to a side conversation", async () => {
  conversation("typed", "cli", 60);
  conversation("side", "sdk-cli");
  const place = await placeOf(bot.folder, { id: "switch-1", time: new Date(Date.now() + 60000).toISOString() });
  assert.match(place.path, /typed\.jsonl$/);
});
