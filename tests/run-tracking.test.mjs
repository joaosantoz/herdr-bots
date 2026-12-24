import "./support/register.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, utimesSync } from "node:fs";
const { world } = await import("herdr");
const source = "../mods/bots/";
const rooms = await import(source + "rooms.js");
const tasks = await import(source + "tasks.js");
const { query } = await import(source + "database.js");
const { RoomCourier } = await import(source + "courier.js");
const { readAgent, readTranscript } = await import(source + "transcript.js");
const { findSaved } = await import(source + "saved.js");
const { keepConversation } = await import("./support/conversations.mjs");

const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {} } };
const folder = () => `${world.home}/botz/editor`;
const claudeFile = () => `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
const droidFile = () => `${world.home}/.factory/sessions/${folder().replaceAll("/", "-")}`;
const devinFile = () => `${world.home}/.local/share/devin/cli`;
let count = 0;
let clock = 0;
const identity = () => `entry-${(count += 1)}`;
const now = () => new Date(Date.now() + (clock += 1)).toISOString();
const append = (path, entry) => appendFileSync(path, `${JSON.stringify(entry)}\n`);

const claude = {
  entry: (type, content, { stop_reason, ...more } = {}) => append(`${claudeFile()}/s.jsonl`, { type, message: { content, stop_reason }, uuid: identity(), timestamp: now(), ...more }),
  prompt: (text, more) => claude.entry("user", text, more),
  reply: (text) => claude.entry("assistant", [{ type: "text", text }]),
  work: (text) => {
    const id = identity();
    claude.entry("assistant", [...(text ? [{ type: "text", text }] : []), { type: "tool_use", id, name: "Bash", input: { command: "ls" } }], { stop_reason: "tool_use" });
    claude.entry("user", [{ type: "tool_result", tool_use_id: id, content: "ok" }]);
  },
  compact: () => {
    append(`${claudeFile()}/s.jsonl`, {
      type: "system",
      subtype: "compact_boundary",
      content: "Conversation compacted",
      isMeta: false,
      uuid: identity(),
      timestamp: now(),
      compactMetadata: { trigger: "auto" },
    });
    claude.prompt("This session is being continued. Summary: made up", {
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      timestamp: new Date(Date.now() - 1800000).toISOString(),
    });
  },
  steer: (prompt) =>
    append(`${claudeFile()}/s.jsonl`, {
      type: "attachment",
      uuid: identity(),
      timestamp: now(),
      attachment: { type: "queued_command", prompt, commandMode: "prompt", origin: { kind: "human" } },
    }),
  fail: (text) =>
    claude.entry("assistant", [{ type: "text", text }], {
      isApiErrorMessage: true,
      error: "rate_limit",
      message: { model: "<synthetic>", stop_reason: "stop_sequence", content: [{ type: "text", text }] },
    }),
};
const droid = {
  message: (role, content, more = {}) =>
    append(`${droidFile()}/s.jsonl`, { type: "message", id: identity(), timestamp: now(), message: { role, content, ...more } }),
  prompt: (text) => droid.message("user", [{ type: "text", text }]),
  steer: (text) => droid.prompt(text),
  reply: (text) => droid.message("assistant", [{ type: "text", text }]),
  work: (text) => {
    const id = identity();
    droid.message("assistant", [...(text ? [{ type: "text", text }] : []), { type: "tool_use", id, name: "Execute", input: { command: "ls", summary: "List the files", timeout: 60, riskLevel: "low" } }]);
    droid.message("user", [{ type: "tool_result", tool_use_id: id, content: "ok" }]);
  },
  notice: (text) => droid.message("user", [{ type: "text", text }], { visibility: "user_only", systemNotice: true }),
  end: (reason = "completed") => append(`${droidFile()}/s.jsonl`, { type: "agent_turn_outcome", turnId: identity(), resultKind: "text", reason }),
};
const sql = (statement) => execFileSync("sqlite3", [`${devinFile()}/sessions.db`], { input: statement });
const text = (value) => `cast(x'${Buffer.from(value).toString("hex")}' as text)`;
const devin = {
  node: (message, parent = devin.last, metadata = {}) => {
    devin.last = devin.count += 1;
    sql(
      `insert into message_nodes values ('one', ${devin.last}, ${parent ?? "null"}, ${text(JSON.stringify(message))}, ${Math.floor(Date.now() / 1000)}, ${text(JSON.stringify({ summarized_from: null, ...metadata }))}); update sessions set main_chain_id = ${devin.last};`,
    );
  },
  prompt: (content) => devin.node({ role: "user", content, metadata: { is_user_input: true } }),
  steer: (content) => devin.prompt(content),
  reply: (content) => devin.node({ role: "assistant", content, tool_calls: [], metadata: { finish_reason: "stop" } }),
  work: (content = "") => {
    const id = identity();
    devin.node({ role: "assistant", content, tool_calls: [{ id, name: "exec" }], metadata: {} });
    devin.node({ role: "tool", content: "ok", tool_call_id: id });
    sql(`insert into tool_call_state values ('one', '${id}', '{"title":"Ran ls"}', null)`);
  },
  compact: () => {
    const from = devin.last;
    sql(`insert into message_nodes values ('one', ${(devin.count += 1)}, null, '{"role":"system","content":"rules"}', 1000, '{}')`);
    devin.node({ role: "user", content: "Summary: made up" }, devin.count, { summarized_from: from });
  },
};
const agents = { claude, droid, devin };
let courier;
let agent;

beforeEach(async () => {
  rmSync(world.home, { recursive: true, force: true });
  for (const path of [folder(), `${world.home}/botz/reviewer`, claudeFile(), droidFile(), devinFile()]) mkdirSync(path, { recursive: true });
  Object.assign(devin, { last: null, count: 0 });
  sql(`create table sessions (id text primary key, working_directory text, last_activity_at integer, main_chain_id integer, hidden integer default 0);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text, unique(session_id, node_id));
    create table tool_call_state (session_id text, tool_call_id text, tool_call_json text, tool_call_update_json text);
    insert into sessions values ('one', ${text(folder())}, 1, null, 0);`);
  Object.assign(world, {
    shared: {},
    bots: { editor: "idle", reviewer: "idle" },
    hc: [],
    notified: [],
    props: { botsRoot: "~/botz" },
    beforeExec: null,
    afterExec: null,
  });
  world.onHc = (args) => {
    if (args[0] === "send") {
      world.bots.editor = "working";
      agents[agent].prompt(args[4]);
    }
  };
  courier = new RoomCourier();
  courier.init(cx);
});
beforeEach(keepConversation);
after(() => rmSync(world.home, { recursive: true, force: true }));

async function startTask(name) {
  agent = name;
  await query`insert or replace into bots (name, agent) values ('editor', ${name})`;
  agents[name].prompt("an old question");
  agents[name].reply("an old answer");
  if (name === "droid") droid.end();
  await tasks.createTask({ title: "Count", details: "all of it", bot: "editor" });
  await tasks.startTask(1, "todo");
  await courier.advance();
}
async function startRoom(name) {
  agent = name;
  await query`insert or replace into bots (name, agent) values ('editor', ${name})`;
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.readRooms();
  await rooms.postMessage("one", "", "hi", 0, ["editor"]);
  await courier.advance();
}
async function finish() {
  world.bots.editor = "idle";
  await courier.advance();
  courier.settled.forEach((_time, key) => courier.settled.set(key, Date.now() - 30000));
  await courier.advance();
}
const run = async () => (await query`select state, reply, problem from task_runs`)[0];
const answered = (reply) => ({ state: "answered", reply, problem: null });
const delivery = async () => (await query`select state from room_deliveries`)[0].state;
const answers = async () => (await query`select text from room_messages where sender = 'editor'`).map((row) => row.text);
const interrupted = () => world.hc.some(([name]) => name === "interrupt");

for (const name of ["claude", "devin"]) {
  test(`${name}: a compaction in the middle of a task does not end it`, async () => {
    await startTask(name);
    agents[name].work("Let me look");
    agents[name].compact();
    agents[name].work();
    agents[name].reply("42\nRESULT: done");
    await finish();
    assert.deepEqual(await run(), answered("42"));
  });
  test(`${name}: a compaction after the last answer keeps it`, async () => {
    await startTask(name);
    agents[name].reply("42\nRESULT: done");
    agents[name].compact();
    await finish();
    assert.deepEqual(await run(), answered("42"));
  });
  test(`${name}: stop interrupts a task that was compacted`, async () => {
    await startTask(name);
    agents[name].work("Let me look");
    agents[name].compact();
    await tasks.stopTask(1);
    await courier.advance();
    assert.equal(interrupted(), true);
    assert.equal((await run()).state, "stopped");
  });
  test(`${name}: a compaction does not end a room turn, and stop still interrupts it`, async () => {
    await startRoom(name);
    agents[name].work("Let me look");
    agents[name].compact();
    agents[name].reply("42");
    await finish();
    assert.deepEqual(await answers(), ["42"]);
    await rooms.postMessage("one", "", "again", 0, ["editor"]);
    await courier.advance();
    agents[name].compact();
    await rooms.stopRoom("one");
    await courier.advance();
    assert.equal(interrupted(), true);
  });
  test(`${name}: a compaction is a small event in the conversation`, async () => {
    agent = name;
    agents[name].prompt("hello");
    agents[name].reply("hi");
    agents[name].compact();
    agents[name].reply("back");
    const items = await readAgent(name, { name: "editor", folder: folder() }, 400);
    assert.deepEqual(
      items.map((item) => [item.kind, item.text ?? item.title]),
      [
        ["mine", "hello"],
        ["reply", "hi"],
        ["event", "Summarized the earlier conversation"],
        ["reply", "back"],
      ],
    );
  });
}

test("droid: a turn that ended well with a tool is answered", async () => {
  await startRoom("droid");
  droid.work("The plan is ready");
  droid.end("spec_handoff");
  await finish();
  assert.deepEqual(await answers(), ["The plan is ready"]);
});

test("claude: an error of the agent is never an answer and says why", async () => {
  await startTask("claude");
  claude.work("Let me look");
  claude.fail("You've reached the made up limit\nmore");
  await finish();
  assert.deepEqual(await run(), { state: "failed", reply: null, problem: "You've reached the made up limit" });
});
test("claude: an error in a room is never posted, nor the sentence before it", async () => {
  await startRoom("claude");
  claude.work("Let me look");
  claude.fail("You've reached the made up limit");
  await query`update room_deliveries set sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')`;
  await finish();
  assert.deepEqual(await answers(), []);
  assert.equal(await delivery(), "failed");
});
test("claude: work that goes on after an error is answered", async () => {
  await startTask("claude");
  claude.fail("Made up overload");
  claude.reply("42\nRESULT: done");
  await finish();
  assert.deepEqual(await run(), answered("42"));
});
test("droid: a turn that ended with an error says why", async () => {
  await startTask("droid");
  droid.work("Let me look");
  droid.notice("Made up usage notice");
  droid.end("model_usage_exhausted");
  await finish();
  assert.deepEqual(await run(), { state: "failed", reply: null, problem: "Made up usage notice" });
});
test("droid: a notice after the answer keeps it", async () => {
  await startTask("droid");
  droid.reply("42\nRESULT: done");
  droid.end();
  droid.notice("Made up model notice");
  await finish();
  assert.deepEqual(await run(), answered("42"));
});

for (const name of ["claude", "droid", "devin"]) {
  for (const [what, addition] of Object.entries({
    nothing: () => {},
    "a queued message": () => agents[name].steer("and this too"),
    "a message from another bot": () => agents[name].steer('<hc from="t9 reviewer">look</hc>'),
    "a compaction": () => agents[name].compact?.(),
  }))
    test(`${name}: text before a tool is never the answer of a room, followed by ${what}`, async () => {
      await startRoom(name);
      agents[name].work("Let me look, @reviewer");
      addition();
      await finish();
      assert.equal(await delivery(), "sent");
      assert.deepEqual(await answers(), []);
      agents[name].reply("42");
      await courier.advance();
      assert.deepEqual([await delivery(), await answers()], ["answered", ["42"]]);
    });
  const steps = name === "devin" ? 1100 : 2500;
  const longWork = () => {
    if (name === "devin") {
      const rows = Array.from(
        { length: steps * 2 },
        (_value, index) =>
          `('one', ${devin.count + index + 1}, ${index ? devin.count + index : devin.last}, ${index % 2 ? `'{"role":"tool","content":"ok"}'` : `'{"role":"assistant","content":"","tool_calls":[{"id":"x"}]}'`}, ${Math.floor(Date.now() / 1000)}, '{}')`,
      );
      sql(`insert into message_nodes values ${rows.join(",")}`);
      devin.count += steps * 2;
      devin.last = devin.count;
      return;
    }
    for (let step = 0; step < steps; step += 1) agents[name].work();
  };
  test(`${name}: a very long turn keeps its task`, async () => {
    await startTask(name);
    longWork();
    agents[name].reply("42\nRESULT: done");
    await finish();
    assert.deepEqual(await run(), answered("42"));
  });
  test(`${name}: a very long turn keeps its room, and stop interrupts it`, async () => {
    await startRoom(name);
    longWork();
    agents[name].reply("42");
    await finish();
    assert.deepEqual(await answers(), ["42"]);
    await rooms.postMessage("one", "", "again", 0, ["editor"]);
    await courier.advance();
    longWork();
    await rooms.stopRoom("one");
    await courier.advance();
    assert.equal(interrupted(), true);
  });
  test(`${name}: a message during the work belongs to the task`, async () => {
    await startTask(name);
    agents[name].work("Let me look");
    agents[name].steer("count the small ones too");
    agents[name].work();
    agents[name].reply("43\nRESULT: done");
    await finish();
    assert.deepEqual(await run(), answered("43"));
  });
  test(`${name}: a message during the work belongs to the room turn`, async () => {
    await startRoom(name);
    agents[name].work("Let me look");
    agents[name].steer("count the small ones too");
    agents[name].reply("43");
    await finish();
    assert.deepEqual(await answers(), ["43"]);
  });
  test(`${name}: a message after the answer is another turn`, async () => {
    await startTask(name);
    agents[name].work("Let me look");
    agents[name].reply("42\nRESULT: done");
    agents[name].prompt("thanks, and what is the weather?");
    agents[name].reply("sunny");
    await finish();
    assert.deepEqual(await run(), answered("42"));
  });
  test(`${name}: stop leaves the bot alone in a message after the answer`, async () => {
    await startTask(name);
    agents[name].reply("42\nRESULT: done");
    agents[name].prompt("what is the weather?");
    agents[name].work("Let me see");
    await tasks.stopTask(1);
    await courier.advance();
    assert.equal(interrupted(), false);
    assert.deepEqual(await run(), answered("42"));
  });
}
test("droid: a message after a turn that ended with an error is another turn", async () => {
  await startTask("droid");
  droid.work("Let me look");
  droid.notice("Made up error");
  droid.end("error");
  droid.prompt("what is the weather?");
  droid.reply("sunny");
  await finish();
  assert.deepEqual(await run(), { state: "failed", reply: null, problem: "Made up error" });
});
test("droid: a message in a new conversation is another turn", async () => {
  await startTask("droid");
  droid.work("Let me look");
  append(`${droidFile()}/s.jsonl`, { type: "session_start", id: identity(), cwd: folder() });
  droid.prompt("what is the weather?");
  droid.reply("sunny");
  await finish();
  assert.deepEqual(await run(), { state: "failed", reply: null, problem: "Stopped without a final answer" });
});
test("claude: tens of megabytes of results do not hide the task", async () => {
  await startTask("claude");
  for (let step = 0; step < 30; step += 1) claude.entry("user", [{ type: "tool_result", tool_use_id: identity(), content: "x".repeat(1000000) }]);
  claude.steer("a [task #1] Count is quoted here");
  claude.reply("42\nRESULT: done");
  await finish();
  assert.deepEqual(await run(), answered("42"));
});
test("claude: a time inside a tool request does not cut the search", async () => {
  await startTask("claude");
  claude.entry("assistant", [{ type: "tool_use", id: identity(), name: "mcp__calendar__read", input: { timestamp: "2001-01-01T00:00:00Z" } }]);
  claude.reply("42\nRESULT: done");
  await finish();
  assert.deepEqual(await run(), answered("42"));
});
test("a marker from before the run is not its turn", async () => {
  agent = "claude";
  claude.prompt("[task #1] Count", { timestamp: new Date(Date.now() - 60000).toISOString() });
  claude.entry("assistant", [{ type: "text", text: "old" }], { timestamp: new Date(Date.now() - 59000).toISOString() });
  world.onHc = null;
  await tasks.createTask({ title: "Count", details: "", bot: "editor" });
  await tasks.startTask(1, "todo");
  await courier.advance();
  await finish();
  assert.deepEqual(await run(), { state: "failed", reply: null, problem: "No answer was found. Check the conversation" });
});

test("devin: search finds messages from before a compaction, and not the summary", async () => {
  devin.prompt("where is the lighthouse?");
  devin.reply("the lighthouse is north");
  devin.compact();
  devin.reply("the lighthouse again");
  const found = await findSaved(folder(), ["lighthouse"]);
  assert.deepEqual(found.map((item) => item.text).sort(), ["the lighthouse again", "the lighthouse is north", "where is the lighthouse?"]);
  assert.deepEqual(await findSaved(folder(), ["made", "up"]), []);
});

const bot = () => ({ name: "editor", folder: folder(), address: null });
const words = (items) => items.map((item) => item.text ?? item.title);
const at = (minute) => new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString();
const oldConversations = {
  claude(number, id = `old-${number}`) {
    const path = `${claudeFile()}/${number}.jsonl`;
    append(path, { type: "user", cwd: folder(), uuid: id, timestamp: at(number), message: { content: `Question ${number}` } });
    append(path, { type: "assistant", uuid: `answer-${number}`, timestamp: at(number), message: { content: [{ type: "text", text: `Answer ${number}` }] } });
    utimesSync(path, new Date(at(number)), new Date(at(number)));
  },
  devin(number) {
    const seconds = Date.parse(at(number)) / 1000;
    const question = JSON.stringify({ role: "user", content: `Question ${number}`, metadata: { is_user_input: true } });
    const answer = JSON.stringify({ role: "assistant", content: `Answer ${number}`, tool_calls: [], metadata: {} });
    sql(`insert into sessions values ('old-${number}', ${text(folder())}, ${number - 100}, 2, 0);
      insert into message_nodes values ('old-${number}', 1, null, ${text(question)}, ${seconds}, '{}'), ('old-${number}', 2, 1, ${text(answer)}, ${seconds}, '{}');`);
  },
};

for (const name of ["claude", "devin"]) {
  const write = async () => {
    await query`insert into bots (name, agent) values ('editor', ${name}) on conflict (name) do update set agent = excluded.agent`;
    [1, 2].forEach((number) => oldConversations[name](number));
    agents[name].prompt("Now");
    agents[name].reply("Newest");
  };

  test(`${name}: the chat shows the old conversations above the current one`, async () => {
    await write();
    const items = await readTranscript(bot(), 400);
    assert.deepEqual(words(items), ["Question 1", "Answer 1", "Question 2", "Answer 2", "Now", "Newest"]);
    assert.equal(new Set(items.map((item) => item.id)).size, 6);
    assert.deepEqual(words(await readAgent(name, bot(), 400)), ["Now", "Newest"]);
  });

  test(`${name}: old conversations fill only the space that the current one leaves`, async () => {
    await write();
    const shown = words(await readTranscript(bot(), 3));
    assert.deepEqual(shown.slice(-3), ["Answer 2", "Now", "Newest"]);
    assert.ok(!shown.includes("Answer 1"));
  });

  test(`${name}: at most five conversations are read`, async () => {
    await write();
    [3, 4, 5, 6].forEach((number) => oldConversations[name](number));
    assert.deepEqual(words(await readTranscript(bot(), 400)).filter((word) => word.startsWith("Question")), ["Question 3", "Question 4", "Question 5", "Question 6"]);
  });

  test(`${name}: a message found by the search opens in the old conversation`, async () => {
    await write();
    const results = JSON.stringify(await findSaved(folder(), ["Answer", "1"]));
    const [shown] = (await readTranscript(bot(), 400)).filter((item) => item.text === "Answer 1");
    assert.ok(results.includes(shown.id), results);
  });
}

test("claude: a message copied to the next conversation shows once", async () => {
  oldConversations.claude(1, "same");
  oldConversations.claude(2, "same");
  assert.deepEqual(words(await readTranscript(bot(), 400)), ["Question 2", "Answer 1", "Answer 2"]);
});

test("devin: a long old conversation is cut to the space that is left", async () => {
  await query`insert into bots (name, agent) values ('editor', 'devin') on conflict (name) do update set agent = excluded.agent`;
  oldConversations.devin(1);
  const seconds = Date.parse(at(1)) / 1000;
  const more = [3, 4, 5, 6].map((node) => `('old-1', ${node}, ${node - 1}, ${text(JSON.stringify({ role: "assistant", content: `Step ${node}`, tool_calls: [], metadata: {} }))}, ${seconds}, '{}')`);
  sql(`insert into message_nodes values ${more.join(", ")};`);
  devin.prompt("Now");
  devin.reply("Newest");
  sql("update sessions set main_chain_id = 6 where id = 'old-1'");
  assert.deepEqual(words(await readTranscript(bot(), 3)), ["Step 5", "Step 6", "Now", "Newest"]);
});

const said = (name, session, minute, type, content) => {
  if (name === "claude") {
    append(`${claudeFile()}/${session}.jsonl`, { type, uuid: identity(), timestamp: at(minute), message: { content: type === "user" ? content : [{ type: "text", text: content }] } });
    utimesSync(`${claudeFile()}/${session}.jsonl`, new Date(at(minute)), new Date(at(minute)));
    return;
  }
  const node = (devin.count += 1);
  const message = JSON.stringify({ role: type, content, tool_calls: [], metadata: { is_user_input: type === "user" } });
  sql(`insert into sessions select '${session}', ${text(folder())}, 1, null, 0 where not exists (select 1 from sessions where id = '${session}');
    insert into message_nodes select '${session}', ${node}, main_chain_id, ${text(message)}, ${Date.parse(at(minute)) / 1000}, '{}' from sessions where id = '${session}';
    update sessions set main_chain_id = ${node}, last_activity_at = ${minute + 10} where id = '${session}';`);
};

for (const name of ["claude", "devin"]) {
  test(`${name}: a conversation opened again keeps the messages in the order of time`, async () => {
    await query`insert into bots (name, agent) values ('editor', ${name}) on conflict (name) do update set agent = excluded.agent`;
    said(name, "first", 1, "user", "One");
    said(name, "second", 10, "user", "Two");
    said(name, "first", 20, "user", "Three");
    assert.deepEqual(words(await readTranscript(bot(), 400)), ["One", "Two", "Three"]);
  });
}

test("claude: a message that opens a conversation is not part of the last task of the one before", async () => {
  said("claude", "first", 1, "user", "[task #1] Count");
  said("claude", "second", 10, "user", '<hc from="t9 planner">Hello</hc>');
  said("claude", "second", 11, "assistant", "Hello to you");
  assert.deepEqual(words(await readTranscript(bot(), 400)), ["Received the task Count", "Message from t9 planner", "Hello to you"]);
});

test("devin: a tool with the same id in two conversations shows twice", async () => {
  await query`insert into bots (name, agent) values ('editor', 'devin') on conflict (name) do update set agent = excluded.agent`;
  for (const [index, session] of ["first", "second"].entries()) {
    said("devin", session, index + 1, "user", `Run ${session}`);
    said("devin", session, index + 1, "assistant", "call_0");
    sql(`insert into tool_call_state values ('${session}', 'call_0', '{"title":"Ran ${session}"}', null)`);
  }
  assert.deepEqual(words(await readTranscript(bot(), 400)).filter((word) => word.startsWith("Ran")), ["Ran first", "Ran second"]);
});
