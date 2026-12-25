import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { find, press, texts } from "./support/gpui.mjs";
const { world } = await import("herdr");
const { BotMessages } = await import("../mods/bots/bot-messages.js");
const { beginningOfMessage } = await import("../mods/bots/message-card.js");
const { BotsChat } = await import("../mods/bots/chat.js");
const { Questions } = await import("../mods/bots/questions.js");
const { droidProject } = await import("../mods/bots/droid.js");
const { projectFolder } = await import("../mods/bots/transcript.js");
const start = "2026-12-22T10:00:00.000Z";
let count, messages;
const pathOf = (bot, file = "one") => `${projectFolder(`${world.home}/botz/${bot}`)}/${file}.jsonl`;
const at = (second) => new Date(Date.parse(start) + second * 1000).toISOString();
const entry = (second, type, content, more = {}) => {
  count += 1;
  return `${JSON.stringify({ type, uuid: `entry-${count}`, timestamp: at(second), message: { role: type, content }, ...more })}\n`;
};
const peer = (second, name, body, more = {}) => entry(second, "user", `<agent-message>${body}</agent-message>`, { isMeta: true, origin: { kind: "peer", name, body, ...more } });
const terminal = (second, from, text) => entry(second, "user", `\n\n<pasted_content id="1">\n<hc from="${from}">${text}</hc>\n</pasted_content>`);
const mine = (second, text) => entry(second, "user", text);
const reply = (second, text) => entry(second, "assistant", [{ type: "text", text }]);
const sends = (second, to, message) => entry(second, "assistant", [{ type: "tool_use", id: `send-${second}`, name: "SendMessage", input: { to, message } }]);
const save = (bot, ...lines) => writeFileSync(pathOf(bot), lines.join(""));
const add = (bot, ...lines) => appendFileSync(pathOf(bot), lines.join(""));
const brief = (cards) => cards.map(({ from, to, text }) => `${from} > ${to}: ${text}`);
const cx = { notify() {}, spawn: () => {}, timer: { every() {}, after() {} } };
async function shown(name) {
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = name;
  await chat.load(name, cx);
  return chat;
}
const words = (chat) => chat.items.flatMap((item) => (item.kind === "message" ? brief([item]) : item.kind === "events" ? item.events.map((event) => event.title) : [item.text]));
beforeEach(() => {
  count = 0;
  rmSync(`${world.home}/.claude`, { recursive: true, force: true });
  rmSync(`${world.home}/.factory`, { recursive: true, force: true });
  mkdirSync(`${world.home}/botz`, { recursive: true });
  const names = ["planner", "writer", "reviewer"];
  names.forEach((name) => mkdirSync(projectFolder(`${world.home}/botz/${name}`), { recursive: true }));
  Object.assign(world, { shared: { "bots.agents": Object.fromEntries(names.map((name) => [name, "claude"])) }, bots: {}, outputs: [] });
  messages = new BotMessages();
});

test("one message is received by one bot and sent by the other", async () => {
  save("writer", peer(1, "planner", "Write the text"));
  save("planner", peer(2, "writer", "Done"), terminal(3, "t20 reviewer", "One problem"));
  await messages.refresh(start);
  assert.deepEqual(brief(messages.receivedBy("planner")), ["writer > planner: Done", "reviewer > planner: One problem"]);
  assert.deepEqual(brief(messages.sentBy("planner")), ["planner > writer: Write the text"]);
  assert.deepEqual([messages.sentBy("reviewer").length, messages.receivedBy("reviewer").length], [1, 0]);
});
for (const [how, content] of [["pasted", '\n\n<pasted_content id="1">\n<hc from="t20 reviewer">One problem</hc>\n</pasted_content id="1">\n'], ["short", '<hc from="t20 reviewer">One problem</hc>']]) {
  test(`a ${how} message of a bot that went out with unsent text of the user is shown apart from it`, async () => {
    save("planner", mine(1, `Is this right?${content}`));
    assert.deepEqual(words(await shown("planner")), ["Is this right?", "reviewer > planner: One problem"]);
    assert.deepEqual(words(await shown("reviewer")), []);
    await messages.refresh(start);
    assert.deepEqual(brief(messages.sentBy("reviewer")), ["reviewer > planner: One problem"]);
  });
}

test("text of the user that was pasted is also shown apart from the message of the bot", async () => {
  save("planner", mine(1, '\n\n<pasted_content id="1">\nOne\nTwo\n</pasted_content id="1">\n\n\n<pasted_content id="1">\n<hc from="t20 reviewer">One problem</hc>\n</pasted_content id="1">\n'));
  assert.deepEqual(words(await shown("planner")), ["One\nTwo", "reviewer > planner: One problem"]);
});
for (const [place, quoted] of [["in the middle", 'What is <hc from="t20 reviewer">One problem</hc> about?'], ["at the end", 'What is this? <hc from="t20 reviewer">One problem</hc>'], ["in the last line", 'What is this?\n<hc from="t20 reviewer">One problem</hc>']]) {
  test(`a message of the user that quotes a message of a bot ${place} stays whole`, async () => {
    save("planner", mine(1, quoted), mine(2, `\n\n<pasted_content id="1">\n${quoted}\n</pasted_content id="1">\n`));
    assert.deepEqual(words(await shown("planner")), [quoted, quoted]);
  });
}
test("only what is new is read, and a line is read only when it is complete", async () => {
  save("writer", peer(1, "planner", "One"));
  await messages.refresh(start);
  world.outputs = [];
  await messages.refresh(start);
  assert.deepEqual(world.outputs, [""]);
  const line = peer(2, "planner", "Two");
  add("writer", line.slice(0, 40));
  await messages.refresh(start);
  assert.equal(messages.received.size, 1);
  add("writer", line.slice(40));
  await messages.refresh(start);
  assert.deepEqual(brief(messages.receivedBy("writer")), ["planner > writer: One", "planner > writer: Two"]);
  assert.ok(world.outputs.every((output) => !output.includes("One")));
});
test("a file that starts again is read again, and the same message counts once", async () => {
  const first = peer(1, "planner", "One");
  save("writer", first, reply(2, "x".repeat(500)));
  await messages.refresh(start);
  save("writer", first, peer(3, "planner", "Two"));
  writeFileSync(pathOf("writer", "two"), first);
  await messages.refresh(start);
  assert.deepEqual(brief(messages.receivedBy("writer")), ["planner > writer: One", "planner > writer: Two"]);
});
test("more messages than fit in one reading are all read", async () => {
  save("writer", ...Array.from({ length: 12 }, (_, index) => peer(index, "planner", `${index} ${"x".repeat(1024 * 1024)}`)));
  await messages.refresh(start);
  assert.equal(messages.receivedBy("writer").length, 12);
});
test("subagents, other terminals, removed bots and quoted text are not bots", async () => {
  world.bots = { reviewer: "idle" };
  save("writer",
    peer(1, "general-purpose", "Report", { handback: true }),
    peer(2, "planner", "Report", { handback: true }),
    terminal(3, "t1 terminal-helper", "Hello"),
    peer(4, "gone", "Hello"),
    peer(5, "writer", "To myself"),
    entry(6, "user", [{ type: "tool_result", tool_use_id: "x", content: '<hc from="t1 planner">Quoted</hc> "kind":"peer"' }]),
    peer(7, "planner", "Hidden", {}).replace('"type":"user"', '"isSidechain":true,"type":"user"'),
    terminal(8, "t-reviewer reviewer", "From the bot"),
    terminal(9, "t-reviewer planner", "From a terminal that is not the planner"));
  await messages.refresh(start);
  assert.deepEqual(brief(messages.receivedBy("writer")), ["reviewer > writer: From the bot"]);
});
test("one look at a conversation asks the app the same number of times, with few or many messages", async () => {
  const asksWith = async (size) => {
    save("writer", ...Array.from({ length: size }, (_, index) => terminal(index, "t1 planner", `Message ${index}`)));
    await messages.refresh(start);
    const { shared, bots } = world;
    let asks = 0;
    const counting = (value) => new Proxy(value, { get: (target, key) => (key === "bots.agents" ? ((asks += 1), target[key]) : target[key]), ownKeys: (target) => ((asks += 1), Reflect.ownKeys(target)) });
    Object.assign(world, { shared: counting(shared), bots: counting(bots) });
    const placed = messages.placedIn("writer", [{ id: "first", kind: "mine", text: "Start", time: start }]);
    Object.assign(world, { shared, bots });
    return [placed.length, asks];
  };
  const [few, asksForFew] = await asksWith(2);
  const [many, asksForMany] = await asksWith(200);
  assert.deepEqual([few, many, asksForMany], [3, 201, asksForFew]);
});
test("a bot that uses Droid also receives messages", async () => {
  const folder = droidProject(`${world.home}/botz/writer`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/one.jsonl`, `${JSON.stringify({ type: "message", id: "d1", timestamp: at(1), message: { role: "user", content: [{ type: "text", text: '<hc from="t1 planner">Hi</hc>' }] } })}\n`);
  await messages.refresh(start);
  assert.deepEqual(brief(messages.receivedBy("writer")), ["planner > writer: Hi"]);
});
test("both conversations show the message once, in its place", async () => {
  save("planner", mine(1, "Start"), reply(2, "I will ask"), sends(3, "writer", "Write  the\ntext"), sends(4, "writer", "Never arrived"), peer(8, "writer", "Done"), terminal(9, "t1 terminal-helper", "Hi"), reply(10, "All done"));
  save("writer", peer(5, "planner", "Write the text"), reply(6, "I will write"));
  assert.deepEqual(words(await shown("planner")), ["Start", "I will ask", "Message to writer", "planner > writer: Write the text", "writer > planner: Done", "Message from t1 terminal-helper", "All done"]);
  assert.deepEqual(words(await shown("writer")), ["planner > writer: Write the text", "I will write", "writer > planner: Done"]);
});
test("a summary that was prepared earlier does not pull the messages below it", async () => {
  save("planner", mine(1, "Start"), peer(4, "writer", "Done"), reply(6, "All done"), entry(2, "user", "The summary", { isCompactSummary: true }), mine(8, "Next"), peer(9, "writer", "More"));
  assert.deepEqual(words(await shown("planner")), ["Start", "writer > planner: Done", "All done", "Summarized the earlier conversation", "Next", "writer > planner: More"]);
});
test("a message in the middle of a task is shown between the task and its answer", async () => {
  save("planner", mine(1, "[task #1] Count\n\nCount the files"), sends(2, "writer", "How many?"), peer(4, "writer", "Three"), reply(5, "Three\nRESULT: done"), mine(6, "Thanks"));
  save("writer", peer(3, "planner", "How many?"));
  assert.deepEqual(words(await shown("planner")), ["Worked on the task Count", "planner > writer: How many?", "writer > planner: Three", "Three", "Thanks"]);
});
test("the work of a card is one line, with its last answer below it", async () => {
  const ls = entry(7, "assistant", [{ type: "tool_use", id: "ls", name: "Bash", input: { command: "ls", description: "List files" } }]);
  save("planner", mine(1, "[task #1] Count\n\nCount the files"), reply(2, "I will count"), reply(3, "**Three**\nRESULT: done"), mine(4, "[task #2] Wait"), mine(5, "Thanks"), reply(6, "RESULT: done"), ls, mine(8, "[task #3] Sum\n\nAdd them"), reply(9, "Six"));
  const chat = await shown("planner");
  assert.deepEqual(words(chat), ["Worked on the task Count", "**Three**", "Received the task Wait", "Thanks", "RESULT: done", "List files", "Worked on the task Sum", "Six"]);
  const lines = chat.items.map((item) => texts(chat.row({ name: "planner", status: "idle" }, item, null)));
  assert.ok(lines[0].includes("Worked on the task Count") && lines[1].includes("**Three**"));
  assert.ok(lines[5].includes("Worked on the task Sum"));
  const [first, , waits] = chat.items;
  assert.deepEqual([first, waits].map(({ events }) => Boolean(events[0].detail)), [false, true]);
});
test("messages from before the shown part are left out", async () => {
  save("writer", peer(1, "planner", "Old"), peer(9, "planner", "New"));
  save("planner", mine(5, "Start"));
  assert.deepEqual(words(await shown("planner")), ["Start", "planner > writer: New"]);
  save("planner");
  assert.deepEqual(words(await shown("planner")), []);
});
test("the card shows plain text, and a long one opens and closes", async () => {
  const long = `${"word ".repeat(100)}end`;
  save("writer", peer(1, "planner", "<b>One</b> **problem**"), peer(2, "planner", long));
  const chat = await shown("writer");
  const [short, card] = chat.items;
  const draw = (item) => chat.row({ name: "writer", status: "idle" }, item, null);
  assert.ok(["planner", "→", "writer", "<b>One</b> **problem**"].every((text) => texts(draw(short)).includes(text)));
  assert.equal(find(draw(short), `more-${short.id}`), null);
  assert.ok(!texts(draw(card)).includes(long) && texts(draw(card)).includes("Show more"));
  press(draw(card), `more-${card.id}`, cx);
  assert.ok(texts(draw(card)).includes(long) && texts(draw(card)).includes("Show less"));
});
test("the beginning of a message has three lines", () => {
  assert.equal(beginningOfMessage("a\nb\nc"), "a\nb\nc");
  assert.equal(beginningOfMessage("a\nb\nc\nd"), "a\nb\nc…");
  assert.equal(beginningOfMessage(`${"x".repeat(200)}\nb`), `${"x".repeat(200)}…`);
  assert.equal(beginningOfMessage("x".repeat(286)), `${"x".repeat(285)}…`);
});
