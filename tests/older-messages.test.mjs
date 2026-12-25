import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { cleanUp, prepare } from "./support/command.mjs";
const { world } = await import("herdr");
const { v_flex } = await import("gpui-base");
const { projectFolder, readTranscript } = await import("../mods/bots/transcript.js");
const { droidProject } = await import("../mods/bots/droid.js");
const { ConversationChanged, linesOf } = await import("../mods/bots/older-lines.js");
const { OlderMessages, mostLines } = await import("../mods/bots/older-messages.js");
const { RowWindow } = await import("../mods/bots/row-window.js");
const { query } = await import("../mods/bots/database.js");
const { find } = await import("gpui-kit");
const { groupEvents } = await import("../mods/bots/direct-messages.js");
const { BotsChat } = await import("../mods/bots/chat.js");
const { RoomChat } = await import("../mods/bots/room.js");
const rooms = await import("../mods/bots/rooms.js");

let bot, count;
beforeEach(async () => {
  await prepare();
  count = 0;
  bot = { name: "writer", folder: `${world.home}/botz/writer`, address: null };
  mkdirSync(projectFolder(bot.folder), { recursive: true });
});
after(cleanUp);

const time = (number) => new Date(Date.UTC(2026, 11, 1, 10) + number * 1000).toISOString();
const line = (type, content) => {
  count += 1;
  return JSON.stringify({ type, uuid: `entry-${count}`, timestamp: time(count), message: { role: type, content } });
};
const mine = (text) => line("user", text);
const reply = (text) => line("assistant", [{ type: "text", text }]);
const call = (id) => line("assistant", [{ type: "tool_use", id, name: "Bash", input: { command: `run ${id}`, description: `Step ${id}` } }]);
const answer = (id) => line("user", [{ type: "tool_result", tool_use_id: id, content: `done ${id}` }]);
const pathOf = (name) => `${projectFolder(bot.folder)}/${name}.jsonl`;
const save = (name, lines, age = 0) => {
  writeFileSync(pathOf(name), `${lines.join("\n")}\n`);
  utimesSync(pathOf(name), Date.now() / 1000 - age, Date.now() / 1000 - age);
};
const talk = (size) => Array.from({ length: size }, (_, index) => (index % 2 ? reply(`é😀 answer ${index}`) : mine(`question ${index}`)));

async function readAll(limit, reader = linesOf(bot)) {
  let cursor = await reader.first();
  const parts = [];
  while (!reader.isStart(cursor)) {
    parts.push(await reader.read(cursor, limit));
    cursor = parts.at(-1).next;
  }
  return parts;
}

test("the parts together are the whole conversation, wherever each one starts", async () => {
  save("one", [...talk(15), '{"type":"progress","note":"x"}', call("a"), answer("a"), reply("x".repeat(1_500_000)), ...talk(6)]);
  const whole = await readTranscript(bot, 1000);
  for (const limit of [1, 2, 3, 7, 1000]) {
    const parts = await readAll(limit);
    assert.ok(parts.every((part) => part.count <= limit));
    assert.deepEqual(await linesOf(bot).compose(parts), whole);
  }
});

test("parts go on into the earlier conversations, more than the five that the chat opens", async () => {
  for (let number = 0; number < 8; number += 1) save(`talk-${number}`, talk(4), (8 - number) * 100);
  const items = await linesOf(bot).compose(await readAll(3));
  assert.equal(items.length, 32);
  assert.deepEqual(items.map((item) => item.time), items.map((item) => item.time).toSorted());
});

test("a step and its answer in different parts appear together, or not at all", async () => {
  save("one", [mine("Go"), call("a"), answer("a"), reply("End")]);
  const reader = linesOf(bot);
  const parts = await readAll(1, reader);
  const steps = async (some, newer) => (await reader.compose(some, newer)).filter((item) => item.kind === "event").map((item) => item.detail);
  assert.deepEqual(await steps(parts.slice(0, 2)), []);
  assert.deepEqual(await steps(parts.slice(0, 3)), ["run a\n\ndone a"]);
  assert.deepEqual(await steps(parts.slice(2), parts.slice(0, 2)), []);
  assert.deepEqual(await steps(parts.slice(1), parts.slice(0, 1)), ["run a\n\ndone a"]);
});

test("a part read again is the same after new lines arrive, and a half line waits", async () => {
  save("one", talk(20));
  appendFileSync(pathOf("one"), '{"type":"user","mess');
  const reader = linesOf(bot);
  const first = await reader.read(await reader.first(), 5);
  assert.equal(first.count, 5);
  appendFileSync(pathOf("one"), `age":1}\n${reply("New")}\n`);
  assert.deepEqual((await reader.read(first.from, 5)).content, first.content);
});

const changes = {
  "got smaller": () => writeFileSync(pathOf("one"), readFileSync(pathOf("one"), "utf8").slice(0, 300)),
  "is gone": () => rmSync(pathOf("one")),
  "was replaced by a bigger one": () => { writeFileSync(`${pathOf("one")}.new`, `${talk(60).join("\n")}\n`); renameSync(`${pathOf("one")}.new`, pathOf("one")); },
  "was written again with other lines": () => writeFileSync(pathOf("one"), `${talk(60).join("\n")}\n`),
};
for (const [what, change] of Object.entries(changes)) {
  test(`a file that ${what} is never mixed with what was read before`, async () => {
    save("one", talk(20));
    const reader = linesOf(bot);
    const { next } = await reader.read(await reader.first(), 5);
    change();
    await assert.rejects(reader.read(next, 5), ConversationChanged);
  });
}

test("a Droid conversation is read by parts", async () => {
  await query`insert into bots (name, agent) values ('writer', 'droid') on conflict (name) do update set agent = 'droid'`;
  mkdirSync(droidProject(bot.folder), { recursive: true });
  const lines = Array.from({ length: 9 }, (_, index) => JSON.stringify({ type: "message", id: `m-${index}`, timestamp: time(index), message: { role: index % 2 ? "assistant" : "user", content: [{ type: "text", text: `text ${index}` }] } }));
  writeFileSync(`${droidProject(bot.folder)}/one.jsonl`, `{"type":"session_start"}\n${lines.join("\n")}\n`);
  const whole = await readTranscript(bot, 1000);
  assert.equal(whole.length, 9);
  assert.deepEqual(await linesOf(bot).compose(await readAll(2)), whole);
});

const view = 600;
const heightOf = (item) => (item.kind === "start" ? 30 : 60 + (String(item.id).length * 7 + Number(String(item.id).match(/\d+/)?.[0] ?? 0) * 13) % 90);

function screen(readerOf, live, readLive) {
  const state = { y: 0, height: 0, asked: [], notes: 0, waits: [], live };
  const scroll = { offset: () => ({ y: state.y }), viewport_size: () => ({ width: 700, height: view }), content_size: () => ({ height: state.height }), scroll_to_item: (index) => state.asked.push(index) };
  const rows = new RowWindow(scroll, () => 90, { top: 12, followsEnd: true });
  const older = new OlderMessages(rows, readerOf, readLive && (async () => { state.live = await readLive(); }));
  let places = [];
  const items = () => older.withStart(older.past ?? state.live);
  const layOut = () => {
    const list = items();
    rows.choose(list);
    rows.finish();
    rows.draw(() => "row", v_flex());
    let end = rows.next.lead + 12;
    places = list.map((item) => {
      const isDrawn = rows.next.drawn.has(item.id);
      if (isDrawn) rows.measure(item.id, { height: heightOf(item) });
      const start = end;
      end += rows.next.fixed.get(item.id) ?? heightOf(item);
      return { id: item.id, start, end, isDrawn };
    });
    state.height = Math.max(view, end + 1);
    const asked = state.asked.splice(0).at(-1);
    const reveal = (from, to) => (from < state.y ? from : Math.max(state.y, to - view));
    if (asked === 1) state.y = reveal(places[rows.aim].start + rows.into, places[rows.aim].start + rows.into + view);
    if (asked === 2) state.y = reveal(places[rows.aim].start, places[rows.aim].end);
    if (asked === 4) state.y = reveal(end, end + 1);
    state.y = Math.max(0, Math.min(state.y, state.height - view));
  };
  const settle = () => { layOut(); for (let turn = 0; turn < 60 && rows.advance(); turn += 1) layOut(); };
  const cx = { notify: () => { state.notes += 1; }, spawn: (work) => { state.waits.push(work(cx)); }, sleep: async () => settle() };
  const seen = () => places.filter((place) => place.end > state.y && place.start < state.y + view);
  const wait = async () => { while (state.waits.length) await state.waits.shift(); settle(); };
  const wheel = async (step, isStrict = true) => {
    state.y = Math.max(0, Math.min(state.y + step, state.height - view));
    rows.followScroll(cx);
    older.follow(step < 0, () => state.live, cx);
    layOut();
    const before = new Map(seen().map((place) => [place.id, place.start - state.y]));
    await wait();
    if (!isStrict) return;
    const kept = seen().filter((place) => before.has(place.id));
    assert.ok(kept.length, "nothing of what was read is still on the screen");
    kept.forEach((place) => assert.ok(Math.abs(place.start - state.y - before.get(place.id)) <= 2, `${place.id} moved from ${before.get(place.id)} to ${place.start - state.y}`));
    assert.ok(seen().every((place) => place.isDrawn), "a row on the screen isn't drawn");
  };
  rows.goToEnd();
  settle();
  return { state, rows, older, wheel, seen, settle, cx, wait };
}

const total = (older) => older.shown.reduce((sum, part) => sum + part.count, 0);

test("scrolling up reaches the first message and comes back, with nothing jumping and few lines kept", async () => {
  save("one", talk(4000));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  let most = 0;
  for (let turn = 0; turn < 3000 && shown.seen()[0].id !== "start"; turn += 1) {
    await shown.wheel(-520);
    most = Math.max(most, total(shown.older));
  }
  assert.deepEqual(shown.seen().slice(0, 2).map((place) => place.id), ["start", "entry-1"]);
  assert.ok(most <= mostLines + 200, `${most} lines`);
  assert.ok(shown.older.parts.slice(0, shown.older.left).every((part) => part.content === null));
  for (let turn = 0; turn < 3000 && shown.older.past; turn += 1) {
    await shown.wheel(520);
    most = Math.max(most, total(shown.older));
  }
  assert.ok(most <= mostLines + 200, `${most} lines`);
  assert.equal(shown.seen().at(-1).id, "entry-4000-0");
  assert.deepEqual([shown.older.past, shown.older.parts.length], [null, 0]);
});

test("a short conversation says where it starts, and stays in the latest messages", async () => {
  save("one", talk(30));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  for (let turn = 0; turn < 20; turn += 1) await shown.wheel(-300);
  assert.deepEqual([shown.seen()[0].id, shown.older.past], ["start", null]);
});

test("a new message doesn't move what is read, and the button shows it", async () => {
  save("one", talk(1500));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  while (!shown.older.past) await shown.wheel(-520);
  assert.equal(shown.older.hasNews(shown.state.live), false);
  const before = shown.seen();
  const { past } = shown.older;
  appendFileSync(pathOf("one"), `${reply("News")}\n`);
  shown.state.live = await readTranscript(bot, 400);
  shown.settle();
  assert.deepEqual(shown.seen(), before);
  assert.equal(shown.older.past, past);
  assert.equal(shown.older.hasNews(shown.state.live), true);
});

test("a reading that fails says so, waits for Try again and never looks like the start", async () => {
  save("one", talk(1500));
  let broken = true;
  let readings = 0;
  const reader = () => ({ ...linesOf(bot), read: (...given) => { readings += 1; if (broken) throw new Error("no disk"); return linesOf(bot).read(...given); } });
  const shown = screen(reader, await readTranscript(bot, 400));
  while (!shown.older.error) await shown.wheel(-520);
  for (let turn = 0; turn < 60; turn += 1) await shown.wheel(-520);
  assert.deepEqual([readings, shown.older.startId, shown.older.isLoading], [1, null, false]);
  broken = false;
  shown.older.tryAgain(() => shown.state.live, shown.cx);
  await shown.wait();
  assert.ok(shown.older.past.length > 400);
  assert.equal(shown.older.error, null);
});

test("two turns of the wheel start one reading", async () => {
  save("one", talk(1500));
  let open = 0;
  let most = 0;
  const reader = () => ({ ...linesOf(bot), read: async (...given) => { open += 1; most = Math.max(most, open); const part = await linesOf(bot).read(...given); open -= 1; return part; } });
  const shown = screen(reader, await readTranscript(bot, 400));
  while (!shown.rows.isNearStart()) { shown.state.y = Math.max(shown.state.y - 520, 0); shown.rows.followScroll(shown.cx); shown.settle(); }
  shown.older.follow(true, () => shown.state.live, shown.cx);
  shown.older.follow(true, () => shown.state.live, shown.cx);
  assert.equal(shown.state.waits.length, 1);
  await shown.wait();
  assert.equal(most, 1);
});

test("a file that changes while older messages are read goes back to the latest", async () => {
  save("one", talk(3000));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  while (!shown.older.past) await shown.wheel(-520);
  save("one", talk(3100));
  shown.state.y = shown.rows.shown.lead + 10;
  shown.rows.followScroll(shown.cx);
  shown.older.follow(true, () => shown.state.live, shown.cx);
  await shown.wait();
  assert.deepEqual([shown.older.past, shown.older.error, world.notified.length], [null, null, 1]);
  assert.equal(shown.seen().at(-1).id, "entry-3000-0");
});

const devinPath = () => `${world.home}/.local/share/devin/cli/sessions.db`;
const sql = (input) => execFileSync("sqlite3", [devinPath()], { input });
function devinDb(sessions) {
  mkdirSync(`${world.home}/.local/share/devin/cli`, { recursive: true });
  sql(`create table sessions (id text, working_directory text, hidden integer, last_activity_at integer, main_chain_id integer);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text);
    create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
    begin; ${sessions.join("\n")} commit;`);
}
const firstSecond = 1764583200;
function session(id, size, from, { compactAt = 0, tools = false } = {}) {
  const rows = Array.from({ length: size }, (_, i) => {
    const n = i + 1; const role = i % 2 ? "assistant" : "user";
    const m = JSON.stringify({ role, content: `${id} text ${n} ${tools && i % 2 ? `call-${id}-${n}.` : ""}`, metadata: { is_user_input: role === "user" } });
    const compact = n === compactAt;
    return `insert into message_nodes values ('${id}', ${n}, ${compact ? "null" : i || "null"}, '${m}', ${firstSecond + from + i}, '${compact ? JSON.stringify({ summarized_from: i }) : "{}"}');` + (tools && i % 2 ? `insert into tool_call_state values ('${id}','call-${id}-${n}.','{"title":"T${n}"}','{"status":"completed"}');` : "");
  });
  return `insert into sessions values ('${id}', '${bot.folder}', 0, ${firstSecond + from + size}, ${size}); ${rows.join("\n")}`;
}
const useDevin = () => query`insert into bots (name, agent) values ('writer', 'devin') on conflict (name) do update set agent = 'devin'`;

test("Devin conversations are read by parts, also across a summary, and one that is gone is not a start", async () => {
  await useDevin();
  devinDb([session("s1", 60, 0, { tools: true }), session("s2", 45, 1000, { compactAt: 20, tools: true })]);
  const whole = await readTranscript(bot, 5000);
  for (const limit of [1, 3, 19, 1000]) assert.deepEqual(await linesOf(bot).compose(await readAll(limit)), whole);
  const reader = linesOf(bot);
  const { next } = await reader.read(await reader.first(), 5);
  sql("delete from message_nodes;");
  await assert.rejects(reader.read(next, 5), ConversationChanged);
});

const upTo = async (shown, isDone, step = -520) => { for (let turn = 0; turn < 900 && !isDone(); turn += 1) await shown.wheel(step); };

test("the messages of the agent of before stay on the screen when the older ones come in", async () => {
  save("one", talk(1500));
  await query`insert into bots (name, agent) values ('writer', 'droid') on conflict (name) do update set agent = 'droid'`;
  await query`insert into bot_switches (bot, previous, agent, created_at) values ('writer', 'claude', 'droid', ${time(1500.5)})`;
  mkdirSync(droidProject(bot.folder), { recursive: true });
  const lines = Array.from({ length: 600 }, (_, index) => JSON.stringify({ type: "message", id: `m-${index}`, timestamp: time(1501 + index), message: { role: index % 2 ? "assistant" : "user", content: [{ type: "text", text: `text ${index}` }] } }));
  writeFileSync(`${droidProject(bot.folder)}/one.jsonl`, `${lines.join("\n")}\n`);
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  assert.ok(shown.older.past.some((item) => item.id === "m-0"));
});

for (const offset of [1, 5, 11]) {
  test(`with the first message ${offset} px above the edge, the older ones move nothing`, async () => {
    save("one", talk(1500));
    const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
    shown.state.y = shown.rows.shown.lead + offset;
    await shown.wheel(-0.001);
    assert.ok(shown.older.past);
  });
}

test("a reading that fails on the way down waits, and Try again reads that part", async () => {
  save("one", talk(4000));
  let broken = false;
  let readings = 0;
  const reader = () => ({ ...linesOf(bot), read: (...given) => { readings += 1; if (broken) throw new Error("no disk"); return linesOf(bot).read(...given); } });
  const shown = screen(reader, await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.left > 2);
  [broken, readings] = [true, 0];
  await upTo(shown, () => shown.older.error, 520);
  for (let turn = 0; turn < 20; turn += 1) await shown.wheel(520);
  assert.equal(readings, 1);
  const { left } = shown.older;
  broken = false;
  shown.older.tryAgain(() => shown.state.live, shown.cx);
  shown.older.tryAgain(() => shown.state.live, shown.cx);
  assert.equal(shown.state.waits.length, 1);
  await shown.wait();
  assert.ok(shown.older.left < left);
});

test("a file without messages doesn't stop the lines from leaving the memory", async () => {
  save("one", talk(700), 300);
  save("two", ['{"type":"summary"}', '{"type":"file-history-snapshot"}'], 200);
  save("three", talk(2400), 100);
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  let most = 0;
  await upTo(shown, () => { most = Math.max(most, total(shown.older)); return shown.seen()[0].id === "start"; });
  assert.ok(shown.seen()[0].id === "start" && most <= mostLines + 200, `${most} lines`);
});

test("the lines of a long run of steps leave the memory once the user is past it", async () => {
  save("one", [...talk(300), ...Array.from({ length: 1000 }, (_, index) => [call(`c${index}`), answer(`c${index}`)]).flat(), ...talk(300)]);
  const reader = () => ({ ...linesOf(bot), compose: async (...given) => groupEvents(await linesOf(bot).compose(...given)) });
  const shown = screen(reader, groupEvents(await readTranscript(bot, 400)));
  await upTo(shown, () => shown.seen()[0].id === "start");
  assert.ok(shown.seen()[0].id === "start" && total(shown.older) <= mostLines, `${total(shown.older)} lines`);
});

test("a step answered much later is not shown without its answer", async () => {
  save("one", [mine("Go"), call("late"), ...talk(6), answer("late"), reply("End")]);
  const parts = await readAll(1);
  for (let left = 1; left < parts.length; left += 1) {
    const steps = (await linesOf(bot).compose(parts.slice(left), parts.slice(0, left))).filter((item) => item.kind === "event");
    assert.ok(steps.every((step) => step.detail.includes("done late")), `from ${left}`);
  }
});

const host = (waits) => ({ notify() {}, spawn: (work) => waits.push(work(host(waits))), sleep: async () => {}, timer: { every() {}, after() {} }, write_to_clipboard() {} });
const press = (element, cx) => element.node.calls.find(([name]) => name === "on_click")[1][0]({}, cx);

for (const [what, Screen, name, live] of [["chat", BotsChat, "writer", "items"], ["room", RoomChat, "#team", "messages"]]) {
  test(`in a ${what}, Back to the latest returns and forgets the older messages`, () => {
    world.shared["bots.selected"] = name;
    const cx = host([]);
    const view = new Screen();
    view.init(cx, { retry() {} });
    view.older.past = [{ kind: "mine", id: 1, time: time(1), text: "old" }];
    view.older.lastSeen = 5;
    view[live] = [{ kind: "mine", id: 6, time: time(6), text: "new" }];
    const notices = view.older.notices(() => view[live], (cx) => view.showLatest(cx));
    const button = notices.map((element) => find(element, "show-latest")).find(Boolean);
    press(button, cx);
    assert.deepEqual([view.older.past, view.rows.isFollowing()], [null, true]);
  });
}

test("a room that is renamed while its older messages are read goes on to its first message", async () => {
  await query`insert into rooms (name) values ('one')`;
  await query`with recursive numbers(number) as (select 1 union all select number + 1 from numbers where number < 900)
    insert into room_messages (room, sender, text, depth, created_at) select 'one', 'writer', 'Message ' || number, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 1800000000 + number, 'unixepoch') from numbers`;
  const view = new RoomChat();
  view.init(host([]));
  view.name = "one";
  const shown = screen(view.older.readerOf, await rooms.readMessages("one"));
  await upTo(shown, () => shown.older.past);
  await rooms.changeRoom("one", "two", ["writer", "reviewer"]);
  view.name = "two";
  await upTo(shown, () => shown.seen()[0].id === "start");
  assert.equal(shown.older.withStart(shown.older.past)[1].text, "Message 1");
});

test("a step that never got an answer stays on the screen when newer parts leave the memory", async () => {
  save("one", [mine("Go"), call("cut"), ...talk(6), reply("End")]);
  const parts = await readAll(1);
  for (const left of [0, 1, 4]) assert.ok((await linesOf(bot).compose(parts.slice(left), parts.slice(0, left))).some((item) => item.id === "cut"), `from ${left}`);
});

for (const [what, change] of [["points to a message that doesn't exist", "update message_nodes set parent_node_id = 999999 where session_id = 's2' and node_id = 1;"], ["starts with a message that can't be read", "update message_nodes set chat_message = '{bad' where session_id = 's2' and node_id = 1;"]]) {
  test(`a Devin conversation that ${what} still leads to the one before it`, async () => {
    await useDevin();
    devinDb([session("s1", 500, 0), session("s2", 401, 5000)]);
    sql(change);
    const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
    await upTo(shown, () => shown.seen()[0].id === "start");
    assert.deepEqual([shown.seen()[1].id, world.notified.length], ["devin-s1-1", 0]);
  });
}

test("files without messages between two conversations don't move what is read", async () => {
  save("one", talk(1500), 500);
  for (const [index, name] of ["a", "b", "c"].entries()) save(name, ['{"type":"summary"}'], 400 - index);
  save("two", talk(250), 100);
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  assert.ok(shown.older.past.some((item) => item.id === "entry-1351"));
});

test("after a failure on the way up, going down returns to the latest", async () => {
  save("one", talk(1500));
  let broken = false;
  const reader = () => ({ ...linesOf(bot), read: (...given) => { if (broken) throw new Error("no disk"); return linesOf(bot).read(...given); } });
  const shown = screen(reader, await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  broken = true;
  await upTo(shown, () => shown.older.error);
  await upTo(shown, () => !shown.older.past, 520);
  assert.deepEqual([shown.older.past, shown.older.error, shown.seen().at(-1).id], [null, null, "entry-1500-0"]);
});

for (const size of [200, 400, 401]) {
  test(`a room of ${size} messages ends at its first one`, async () => {
    await query`insert into rooms (name) values ('one')`;
    await query`with recursive numbers(number) as (select 1 union all select number + 1 from numbers where number < cast(${String(size)} as integer))
      insert into room_messages (room, sender, text, depth, created_at) select 'one', 'writer', 'Message ' || number, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 1800000000 + number, 'unixepoch') from numbers`;
    const view = new RoomChat();
    view.init(host([]));
    view.name = "one";
    const shown = screen(view.older.readerOf, await rooms.readMessages("one"));
    await upTo(shown, () => shown.seen()[0].id === "start");
    assert.deepEqual([shown.older.withStart(shown.older.past ?? shown.state.live)[1].text, world.notified.length], ["Message 1", 0]);
  });
}

const direct = () => ({ ...linesOf(bot), compose: async (...given) => groupEvents(await linesOf(bot).compose(...given)) });
const latest = async () => groupEvents(await readTranscript(bot, 400));
const room = (number) => mine(`[room team #${number}] Look at this`);
const turns = {
  "300 calls": () => Array.from({ length: 300 }, (_, index) => [call(`c${index}`), answer(`c${index}`)]).flat(),
  "a room message with 250 calls": () => [room(1), ...Array.from({ length: 250 }, (_, index) => [call(`c${index}`), answer(`c${index}`)]).flat(), reply("Room done")],
  "a card with 250 calls": async () => {
    await query`insert into tasks (id, title, details, bot, state) values (7, 'Fix it', '', 'writer', 'doing')`;
    await query`insert into task_runs (task, bot, state, comment, sent_at) values (7, 'writer', 'sent', '', ${time(count + 0.5)})`;
    return [mine("[task #7 Fix it] Do it"), ...Array.from({ length: 250 }, (_, index) => [call(`c${index}`), answer(`c${index}`)]).flat(), reply("Card done")];
  },
};
for (const [what, turn] of Object.entries(turns)) {
  test(`at the end of older messages that finish with ${what}, what arrives appears`, async () => {
    save("one", [...talk(900), ...(await turn())]);
    const shown = screen(direct, await latest());
    await shown.older.followLive(shown.state.live);
    const arrive = async (...lines) => {
      appendFileSync(pathOf("one"), `${lines.join("\n")}\n`);
      const live = await latest();
      const follows = !shown.older.holdsPosition() && shown.rows.isFollowing();
      await shown.older.followLive(live);
      shown.state.live = live;
      if (follows) shown.rows.goToEnd();
      shown.settle();
    };
    const [row] = shown.seen();
    await shown.wheel(-1, false);
    assert.ok(shown.older.past && shown.seen().at(-1).id === shown.older.past.at(-1).id, `after ${row.id}`);
    for (let turnOfWheel = 0; turnOfWheel < 60; turnOfWheel += 1) await shown.wheel(520);
    assert.equal(shown.older.holdsPosition(), false);
    for (const text of ["First", "Second", "Third"]) {
      await arrive(mine(`${text}?`), reply(`${text}!`));
      const last = shown.older.withStart(shown.older.past ?? shown.state.live).at(-1);
      assert.deepEqual([last.text, shown.seen().at(-1).id], [`${text}!`, last.id]);
    }
    await arrive(...talk(60));
    await arrive(reply("Last"));
    assert.ok(shown.older.past === null);
    while (!shown.older.past) await shown.wheel(-520, false);
    assert.equal(shown.older.holdsPosition(), true);
  });
}

test("more than 400 new lines that arrive during the reading are reached by scrolling down", async () => {
  save("one", talk(1500));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  appendFileSync(pathOf("one"), `${talk(600).join("\n")}\n`);
  shown.state.live = await readTranscript(bot, 400);
  await upTo(shown, () => shown.seen().at(-1).id === "entry-2100-0", 520);
  assert.equal(shown.seen().at(-1).id, "entry-2100-0");
});

test("a file that changes asks for a new drawing", async () => {
  save("one", talk(3000));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  shown.older.needsOlder = () => true;
  shown.older.loadOlder = async () => { shown.state.notes = 0; throw new ConversationChanged("changed"); };
  shown.older.start(true, () => shown.state.live, shown.cx);
  await shown.wait();
  assert.deepEqual([shown.older.past, shown.state.notes], [null, 1]);
});

test("the wheel moves nothing in a conversation that fits on the screen, and reads it once", async () => {
  save("one", talk(2));
  let readings = 0;
  const reader = () => ({ ...linesOf(bot), first: () => { readings += 1; return linesOf(bot).first(); } });
  const shown = screen(reader, await readTranscript(bot, 400));
  const before = shown.seen();
  for (let turn = 0; turn < 5; turn += 1) await shown.wheel(-100);
  assert.deepEqual([shown.seen(), readings], [before, 1]);
});

test("a chat that grows after it fitted on the screen is read once more and shows its start", async () => {
  save("one", talk(2));
  let readings = 0;
  const reader = () => ({ ...linesOf(bot), first: () => { readings += 1; assert.ok(readings < 20, "reads without end"); return linesOf(bot).first(); } });
  const shown = screen(reader, await readTranscript(bot, 400));
  await shown.wheel(-100);
  appendFileSync(pathOf("one"), `${talk(40).join("\n")}\n`);
  shown.state.live = await readTranscript(bot, 400);
  shown.settle();
  await upTo(shown, () => shown.seen()[0].id === "start");
  assert.deepEqual([shown.seen()[0].id, shown.older.error], ["start", null]);
});

test("two updates at the same time leave the newest message on the screen", async () => {
  save("one", [...talk(900), ...turns["300 calls"]()]);
  const shown = screen(direct, await latest());
  await shown.wheel(-1, false);
  for (let turn = 0; turn < 60; turn += 1) await shown.wheel(520);
  assert.ok(shown.older.isLive);
  appendFileSync(pathOf("one"), `${reply("First")}\n`);
  const first = await latest();
  const { reader } = shown.older;
  const compose = reader.compose;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  reader.compose = async (...given) => { const items = await compose(...given); await held; return items; };
  const one = shown.older.followLive(first);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  appendFileSync(pathOf("one"), `${reply("Second")}\n`);
  const two = shown.older.followLive(await latest());
  release();
  await Promise.all([one, two]);
  assert.equal((shown.older.past ?? await latest()).at(-1).text, "Second");
});

async function liveAgain() {
  save("one", [...talk(900), ...turns["300 calls"]()]);
  const shown = screen(direct, await latest());
  await shown.wheel(-1, false);
  for (let turn = 0; turn < 60; turn += 1) await shown.wheel(520);
  assert.ok(shown.older.isLive);
  return shown;
}

const isDone = (work) => Promise.race([work.then(() => true), new Promise((resolve) => { setTimeout(() => resolve(false), 200); })]);
const exits = {
  "another chat": (shown) => shown.older.leave(),
  "scrolling up": (shown) => { shown.state.y -= 100; shown.older.follow(true, () => shown.state.live, { ...shown.cx, spawn: () => {} }); },
};
for (const [what, exit] of Object.entries(exits)) {
  test(`a reading that never ends holds no update after ${what}`, async () => {
    const shown = await liveAgain();
    shown.older.reader.first = () => new Promise(() => {});
    appendFileSync(pathOf("one"), `${reply("First")}\n`);
    const waiting = shown.older.followLive(await latest());
    assert.equal(await isDone(waiting), false);
    exit(shown);
    assert.deepEqual([await isDone(waiting), await isDone(shown.older.followLive(await latest()))], [true, true]);
  });
}

test("a small movement up at the end changes nothing, and a real one leaves the latest", async () => {
  const shown = await liveAgain();
  const { past } = shown.older;
  for (let turn = 0; turn < 5; turn += 1) {
    await shown.wheel(-10);
    assert.deepEqual([shown.older.holdsPosition(), shown.older.past === past], [false, true]);
    await shown.wheel(10);
  }
  await shown.wheel(-100);
  assert.ok(shown.older.holdsPosition());
});

test("the end joins the latest messages also when a message of another bot came after they were read", async () => {
  save("one", talk(1500));
  const card = { kind: "message", id: "card", time: time(1499.5), from: "planner", to: "writer", text: "Hello" };
  const withCard = (items) => items.toSpliced(-1, 0, card);
  const reader = () => {
    const lines = linesOf(bot);
    return { ...lines, compose: async (parts, newer) => { const items = await lines.compose(parts, newer); return items.at(-1)?.id === "entry-1500-0" ? withCard(items) : items; } };
  };
  let reads = 0;
  const shown = screen(reader, await readTranscript(bot, 400), async () => { reads += 1; return withCard(await readTranscript(bot, 400)); });
  while (!shown.older.past) await shown.wheel(-520);
  for (let turn = 0; turn < 300 && shown.older.past; turn += 1) await shown.wheel(520, false);
  assert.deepEqual([shown.older.past, reads], [null, 1]);
  assert.deepEqual(shown.seen().slice(-2).map((place) => place.id), ["card", "entry-1500-0"]);
});

test("a stuck reading of one conversation doesn't stop the next one from being followed", async () => {
  const shown = await liveAgain();
  shown.older.reader.first = () => new Promise(() => {});
  appendFileSync(pathOf("one"), `${reply("First")}\n`);
  shown.older.followLive(await latest());
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  shown.older.leave();
  shown.state.live = await latest();
  shown.rows.goToEnd();
  shown.settle();
  await shown.wheel(-1, false);
  for (let turn = 0; turn < 60; turn += 1) await shown.wheel(520, false);
  appendFileSync(pathOf("one"), `${reply("Second")}\n`);
  const live = await latest();
  assert.equal(await isDone(shown.older.followLive(live)), true);
  assert.equal((shown.older.past ?? live).at(-1).text, "Second");
});

for (const [View, item] of [[BotsChat, "chat"], [RoomChat, "room"]]) {
  test(`Back to the latest lets a ${item} go on when a reading is stuck`, async () => {
    save("one", talk(4));
    await query`insert into rooms (name) values ('writer')`;
    await query`insert into room_messages (room, sender, text, depth) values ('writer', 'writer', 'Hello', 0)`;
    const view = new View();
    view.init(host([]));
    view.name = "writer";
    await view.load("writer", host([]));
    view.older.past = [];
    view.older.beginLive();
    view.older.canJoin = () => false;
    view.older.catchUp = () => new Promise(() => {});
    const waiting = view.load("writer", host([]));
    assert.equal(await isDone(waiting), false);
    view.showLatest(host([]));
    assert.deepEqual([await isDone(waiting), await isDone(view.load("writer", host([])))], [true, true]);
  });
}

test("a file that is gone when the user scrolls to the end returns to the latest and says why", async () => {
  save("one", talk(1500));
  const shown = screen(() => linesOf(bot), await readTranscript(bot, 400));
  await upTo(shown, () => shown.older.past);
  rmSync(pathOf("one"));
  shown.state.live = [];
  for (let turn = 0; turn < 150 && shown.older.past; turn += 1) await shown.wheel(520, false);
  assert.deepEqual([shown.older.past, shown.older.error, world.notified.length], [null, null, 1]);
});

test("an update that finds no conversation leaves the older messages and says why", async () => {
  save("one", talk(1500));
  const view = new BotsChat();
  view.init(host([]));
  view.name = "writer";
  await view.load("writer", host([]));
  const shown = screen(view.older.readerOf, view.items);
  await upTo(shown, () => shown.older.past);
  view.older = shown.older;
  rmSync(pathOf("one"));
  await view.load("writer", host([]));
  assert.deepEqual([view.items, view.older.past, view.older.notices(() => view.items, () => {}).length, world.notified.length], [[], null, 0, 1]);
});

const waysBack = {
  "leaving": async (shown) => {
    shown.older.leave();
    shown.state.live = await latest();
    shown.rows.goToEnd();
    shown.settle();
    await shown.wheel(-1, false);
  },
  "scrolling up": (shown) => shown.wheel(-600, false),
};
for (const [what, goAway] of Object.entries(waysBack)) {
  test(`updates that waited before ${what} don't hide the newest one after the return to the end`, async () => {
    const shown = await liveAgain();
    const { older } = shown;
    const arrive = async (text) => {
      appendFileSync(pathOf("one"), `${reply(text)}\n`);
      return latest();
    };
    const { catchUp } = older;
    let release;
    older.catchUp = async (...given) => {
      await new Promise((resolve) => { release = resolve; });
      return catchUp.apply(older, given);
    };
    const old = [older.followLive(await arrive("First"))];
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    old.push(older.followLive(await arrive("Second")));
    delete older.catchUp;
    shown.state.live = await latest();
    await goAway(shown);
    await Promise.all(old);
    for (let turn = 0; turn < 60 && !older.isLive; turn += 1) await shown.wheel(520, false);
    assert.ok(older.isLive);
    const runs = [];
    const { followOnce } = older;
    older.followOnce = (live) => {
      runs.push(live.at(-1).text);
      return followOnce.call(older, live);
    };
    const live = await arrive("Third");
    release();
    await older.followLive(live);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    assert.deepEqual([runs, (older.past ?? live).at(-1).text], [["Third"], "Third"]);
  });
}
