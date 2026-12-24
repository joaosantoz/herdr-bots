import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const { readKeeping } = await import("../mods/bots/kept-lines.js");
const { projectFolder, readConverted, readTranscript } = await import("../mods/bots/transcript.js");
const { BotsChat } = await import("../mods/bots/chat.js");
const { Questions } = await import("../mods/bots/questions.js");
const cx = { notify() {}, spawn: () => {}, timer: { every() {}, after() {} } };
let bot, count;

const pathOf = (name, file = "one") => `${projectFolder(`${world.home}/botz/${name}`)}/${file}.jsonl`;
const line = (type, content, more = {}) => {
  count += 1;
  return JSON.stringify({ type, uuid: `entry-${count}`, timestamp: new Date(Date.UTC(2026, 11, 22, 10) + count * 1000).toISOString(), message: { role: type, content }, ...more });
};
const mine = (text) => line("user", text);
const reply = (text) => line("assistant", [{ type: "text", text }]);
const call = (id) => line("assistant", [{ type: "tool_use", id, name: "Bash", input: { command: "ls", description: `Step ${id}` } }]);
const answer = (id, content, isError = false) => line("user", [{ type: "tool_result", tool_use_id: id, content, is_error: isError }]);
const save = (lines, end = "\n", file = "one") => writeFileSync(pathOf("writer", file), lines.join("\n") + end);
const linesIn = (output) => output.split("\n").filter((row) => row.includes('"uuid":')).length;

async function shown(limit = 400) {
  world.outputs = [];
  const items = await readTranscript(bot, limit, readConverted);
  const converted = world.outputs.reduce((sum, output) => sum + linesIn(output), 0);
  assert.deepEqual(items, await readTranscript(bot, limit));
  return { converted, words: items.map((item) => item.title ?? item.text) };
}

beforeEach(async () => {
  count = 0;
  rmSync(`${world.home}/.claude`, { recursive: true, force: true });
  ["writer", "planner"].forEach((name) => {
    mkdirSync(`${world.home}/botz/${name}`, { recursive: true });
    mkdirSync(projectFolder(`${world.home}/botz/${name}`), { recursive: true });
  });
  bot = { name: "writer", folder: `${world.home}/botz/writer`, address: null };
  Object.assign(world, { shared: { "bots.agents": { writer: "claude", planner: "claude" } }, bots: {}, outputs: [], beforeExec: null });
  await shown();
});

test("reading a conversation again converts only the new lines", async () => {
  const lines = Array.from({ length: 50 }, (_, index) => [mine(`Question ${index}`), reply(`Answer ${index}`)]).flat();
  save(lines);
  assert.equal((await shown()).converted, 100);
  assert.equal((await shown()).converted, 0);
  save([...lines, mine("One more")]);
  const { converted, words } = await shown();
  assert.deepEqual([converted, words.length, words.at(-1)], [1, 101, "One more"]);
});

test("the short reading of the list doesn't make the open conversation convert its lines again", async () => {
  save(Array.from({ length: 100 }, (_, index) => mine(`Line ${index}`)));
  await shown(400);
  await shown(60);
  assert.equal((await shown(400)).converted, 0);
});

test("a line that was written by half appears when it is complete", async () => {
  const [first, second] = [mine("Hello"), reply("The whole answer")];
  save([first, second.slice(0, 90)], "");
  assert.deepEqual((await shown()).words, ["Hello"]);
  save([first, second]);
  assert.deepEqual((await shown()).words, ["Hello", "The whole answer"]);
});

test("the result of a step that arrives later changes the step", async () => {
  const lines = [mine("Go"), call("one")];
  save(lines);
  await shown();
  save([...lines, answer("one", "It broke", true)]);
  await shown();
  const step = (await readTranscript(bot, 400, readConverted)).at(-1);
  assert.deepEqual([step.failed, step.detail], [true, "ls\n\nIt broke"]);
});

test("a text that changed in a file of the same size is read again", async () => {
  const lines = [mine("First"), reply("Old answer"), mine("Last")];
  save(lines);
  await shown();
  save(lines.map((text) => text.replace("Old answer", "New answer")));
  assert.deepEqual((await shown()).words, ["First", "New answer", "Last"]);
});

test("a conversation that is cut, replaced, continued in another file or gone shows what the files say", async () => {
  const lines = [mine("One"), reply("Two"), mine("Three")];
  save(lines);
  await shown();
  save(lines.slice(0, 1));
  assert.deepEqual((await shown()).words, ["One"]);
  save([mine("Another start")]);
  assert.deepEqual((await shown()).words, ["Another start"]);
  save([mine("Next file")], "\n", "two");
  assert.deepEqual((await shown()).words, ["Another start", "Next file"]);
  ["one", "two"].forEach((file) => rmSync(pathOf("writer", file)));
  assert.deepEqual((await shown()).words, []);
});

test("equal lines stay as many as they are", async () => {
  const rows = ["a", "a", "b"].map((letter) => letter.repeat(22));
  const read = async () => `${rows.map((digest) => `${digest}text of ${digest[0]}`).join("\n")}\n`;
  assert.deepEqual(await readKeeping("equal", read, (text) => text), [["text of a", "text of a", "text of b"]]);
});

test("the oldest conversations are forgotten when the kept text passes 12 MB", async () => {
  const asked = {};
  const readOf = (name) => async (known) => {
    asked[name] = known;
    return `${name.padEnd(22, ".")}${"x".repeat(5_000_000)}\n`;
  };
  for (const name of ["one", "two", "one", "three", "one", "two"]) await readKeeping(name, readOf(name), (text) => text.length);
  assert.deepEqual([asked.one, asked.three, asked.two], ["one".padEnd(22, "."), "", ""]);
});

test("a conversion that is stopped keeps nothing of itself", async () => {
  const row = `${"d".repeat(22)}text\n`;
  await assert.rejects(readKeeping("stopped", async () => row, () => { throw new Error("interrupted"); }));
  const known = [];
  const read = async (given) => {
    known.push(given);
    return row;
  };
  assert.deepEqual(await readKeeping("stopped", read, (text) => text), [["text"]]);
  assert.deepEqual(known, [""]);
});

test("a line that arrives cut is whole in the next reading", async () => {
  save([mine("Hello"), reply("The whole answer")]);
  world.cutOutput = (command, args) => command === "perl" && args.some((arg) => arg.includes("md5_base64"));
  const cut = await readTranscript(bot, 400, readConverted);
  world.cutOutput = null;
  assert.deepEqual(cut.map((item) => item.text), ["Hello"]);
  assert.deepEqual((await shown()).words, ["Hello", "The whole answer"]);
});

test("the settings of Perl of the user don't change what is read", async () => {
  save([mine("Olá, é só isso 😀")]);
  process.env.PERL_UNICODE = "SD";
  const items = await readTranscript(bot, 400, readConverted).finally(() => delete process.env.PERL_UNICODE);
  assert.deepEqual(items.map((item) => item.text), ["Olá, é só isso 😀"]);
});

test("two readings at the same time show the same lines", async () => {
  const lines = Array.from({ length: 20 }, (_, index) => mine(`Line ${index}`));
  save(lines.slice(0, 10));
  await shown();
  save(lines);
  const both = await Promise.all([400, 400].map((limit) => readTranscript(bot, limit, readConverted)));
  both.forEach((items) => assert.equal(items.length, 20));
  assert.equal((await shown()).converted, 0);
});

test("only the conversation on the screen and the list use the kept lines", () => {
  const folder = new URL("../mods/bots/", import.meta.url);
  const users = readdirSync(folder).filter((file) => file.endsWith(".js") && /\b(?:readConverted|readKeeping)\b/.test(readFileSync(new URL(file, folder), "utf8")));
  assert.deepEqual(users.sort(), ["chat.js", "kept-lines.js", "latest-messages.js", "transcript.js"]);
});

test("a message of a bot is never shown as the user's while the messages between bots are read in parts", async () => {
  const own = mine("My own words");
  const messages = Array.from({ length: 40 }, (_, index) => line("user", `<hc from="t2 planner">Note ${index} ${"word ".repeat(4000)}</hc>`));
  save([own, ...messages]);
  const chat = new BotsChat();
  chat.init(cx, new Questions());
  chat.name = "writer";
  world.outputs = [];
  let isDone = false;
  const seen = [];
  const loading = chat.load("writer", cx).then(() => { isDone = true; });
  while (!isDone) {
    seen.push(chat.items.length);
    await new Promise((done) => setImmediate(done));
  }
  await loading;
  const parts = world.outputs.filter((output) => output.startsWith("line\t"));
  assert.ok(parts.length > 2 && parts.every((part) => part.length < 400_000), `${parts.length} parts`);
  assert.ok(seen.every((length) => length === 0));
  const found = chat.items.flatMap((item) => item.events ?? [item]);
  assert.deepEqual(found.map((item) => [item.kind, item.from ?? item.text]), [["mine", "My own words"], ...messages.map(() => ["message", "planner"])]);
});
