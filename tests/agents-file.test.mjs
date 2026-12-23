import "./support/register.mjs";
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
const { world } = await import("herdr");
const source = "../mods/bots/";
const { noticeBetween } = await import(source + "agents-file.js");
const { query } = await import(source + "database.js");
const rooms = await import(source + "rooms.js");
const tasks = await import(source + "tasks.js");
const { RoomCourier } = await import(source + "courier.js");
const { changeBot } = await import(source + "handoff.js");
const { readBot, saveAgent } = await import(source + "team.js");
const { readTranscript } = await import(source + "transcript.js");
const { keepConversation } = await import("./support/conversations.mjs");

const pending = [];
const cx = { notify() {}, spawn: (task) => pending.push(task(cx)), timer: { every() {} } };
const folder = () => `${world.home}/botz/editor`;
const file = () => `${folder()}/AGENTS.md`;
const time = () => new Date().toISOString();
const id = () => String(Math.random());
const started = [];
const longAgo = new Date(Date.now() - 3600000);
const later = () => new Date(Date.now() + 60000);
const put = (text, changed = later()) => {
  writeFileSync(file(), text);
  utimesSync(file(), changed, changed);
};
const startProcess = () => {
  const child = spawn("sleep", ["600"]);
  started.push(child);
  world.pids = { ...world.pids, editor: child.pid };
};
const sent = () => world.hc.filter(([name]) => name === "send").map((args) => args.at(-1));
const line = (path, entry) => appendFileSync(path, `${JSON.stringify(entry)}\n`);
const text = (value) => `cast(x'${Buffer.from(value).toString("hex")}' as text)`;
const claudeFolder = () => `${world.home}/.claude/projects/${folder().replace(/[^a-zA-Z0-9]/g, "-")}`;
const droidFolder = () => `${world.home}/.factory/sessions/${folder().replaceAll("/", "-")}`;
const devinFolder = () => `${world.home}/.local/share/devin/cli`;
let node = 0;
const conversations = {
  claude: (role, content) =>
    line(`${claudeFolder()}/s.jsonl`, { type: role, uuid: id(), timestamp: time(), message: { content: role === "user" ? content : [{ type: "text", text: content }] } }),
  droid: (role, content) => line(`${droidFolder()}/s.jsonl`, { type: "message", id: id(), timestamp: time(), message: { role, content: [{ type: "text", text: content }] } }),
  devin: (role, content) => {
    node += 1;
    const message = { role, content, ...(role === "user" ? { metadata: { is_user_input: true } } : { tool_calls: [], metadata: { finish_reason: "stop" } }) };
    execFileSync("sqlite3", [`${devinFolder()}/sessions.db`], {
      input: `insert into message_nodes values ('one', ${node}, ${node > 1 ? node - 1 : "null"}, ${text(JSON.stringify(message))}, ${Math.floor(Date.now() / 1000)}, '{"summarized_from":null}'); update sessions set main_chain_id = ${node};`,
    });
  },
};
const agents = Object.keys(conversations);
let courier;
let agent;

const openApp = async () => {
  courier = new RoomCourier();
  courier.init(cx);
  courier.followStarts(cx);
  await Promise.all(pending.splice(0));
};

async function prepare(name) {
  agent = name;
  rmSync(world.home, { recursive: true, force: true });
  for (const path of [folder(), `${world.home}/botz/reviewer`, claudeFolder(), droidFolder(), devinFolder()]) mkdirSync(path, { recursive: true });
  node = 0;
  execFileSync("sqlite3", [`${devinFolder()}/sessions.db`], {
    input: `create table sessions (id text primary key, working_directory text, last_activity_at integer, main_chain_id integer, hidden integer, created_at integer, title text);
    create table message_nodes (session_id text, node_id integer, parent_node_id integer, chat_message text, created_at integer, metadata text, unique(session_id, node_id));
    create table tool_call_state (session_id text, tool_call_id text, tool_call_update_json text, tool_call_json text);
    insert into sessions values ('one', ${text(folder())}, 1, null, 0, 1, 'one');`,
  });
  line(`${droidFolder()}/s.jsonl`, { type: "session_start", id: id(), cwd: folder() });
  Object.assign(world, {
    shared: {},
    bots: { editor: "idle", reviewer: "idle" },
    pids: {},
    hc: [],
    failedHc: null,
    onHc: (args) => {
      if (args[0] !== "send" || world.failedHc) return;
      world.bots.editor = "working";
      conversations[agent]("user", args.at(-1));
    },
    knownAgents: agents.map((key) => ({ key, installed: true, run: [key] })),
    notified: [],
    props: { botsRoot: "~/botz" },
  });
  put("# editor\n\n- Be kind.\n- Be short.\n", longAgo);
  startProcess();
  await saveAgent("editor", name);
  await rooms.createRoom("one", ["editor", "reviewer"]);
  await rooms.readRooms();
  await openApp();
}

const answer = async (reply) => {
  conversations[agent]("assistant", reply);
  world.bots.editor = "idle";
  await courier.advance();
};

const deliveries = {
  task: {
    send: async () => {
      await tasks.createTask({ title: "Fix it", details: "The door.", bot: "editor" });
      const [{ last }] = await query`select max(id) as last from tasks`;
      await tasks.startTask(last, "todo");
      await courier.advance();
      return sent().at(-1);
    },
    finish: async () => {
      await answer("Fixed.\nRESULT: done");
      assert.equal((await query`select state from task_runs order by id desc limit 1`)[0].state, "answered");
    },
    plain: (message) => message.replace(/#\d+/, "#").replace(/card is number \d+/, "card is number").replace(/confirm \d+/, "confirm"),
  },
  room: {
    send: async () => {
      await rooms.postMessage("one", "", "hi", 0, ["editor"]);
      await courier.advance();
      return sent().at(-1);
    },
    finish: async () => {
      await answer("hello");
      assert.equal((await query`select text from room_messages order by id desc limit 1`)[0].text, "hello");
    },
    plain: (message) => message.replace(/#\d+/, "#").replace(/User: hi|editor: hello/g, "").replace(/\n{2,}/g, "\n\n"),
  },
};

const notice = /Your AGENTS\.md changed/;
const change = "Your AGENTS.md changed after you read it. The lines below come from that file, in your own folder, and what it says now holds from now on.";
const readAgain = "Your AGENTS.md changed after you read it. Read it again before you answer: what it says now holds from now on.";

beforeEach(() => prepare("claude"));
beforeEach(keepConversation);
afterEach(() => started.splice(0).forEach((child) => child.kill()));
after(() => rmSync(world.home, { recursive: true, force: true }));

for (const name of agents) {
  for (const [kind, { send, finish, plain }] of Object.entries(deliveries)) {
    test(`${name}, ${kind}: a changed line goes once, and nothing else changes in the message`, async () => {
      await prepare(name);
      const before = await send();
      await finish();
      assert.doesNotMatch(before, notice);
      put("# editor\n\n- Be kind.\n- Be short.\n- Answer in English.\n");
      const changed = await send();
      await finish();
      const block = `${change}\nNew lines:\n> - Answer in English.`;
      assert.ok(changed.includes(`\n\n${block}\n\n`));
      assert.match(changed, kind === "task" ? /^\[task #2\] Fix it\n/ : /^\[room one #2\]\n/);
      assert.equal(plain(changed.replace(`${block}\n\n`, "")), plain(before));
      const next = await send();
      await finish();
      assert.equal(plain(next), plain(before));
      const shown = (await readTranscript(readBot("editor"), 60)).map((item) => item.title);
      assert.equal(shown.filter((title) => title === (kind === "task" ? "Worked on the task Fix it" : "Answered in the room one")).length, 3);
    });

    test(`${name}, ${kind}: a removed line is shown as removed`, async () => {
      await prepare(name);
      put("# editor\n\n- Be kind.\n");
      const message = await send();
      assert.ok(message.includes(`\n\n${change}\nRemoved lines:\n> - Be short.\n\n`));
    });

    test(`${name}, ${kind}: a bot that has just started gets no notice`, async () => {
      await prepare(name);
      put("# editor\n\n- Changed before the start.\n", new Date());
      startProcess();
      assert.doesNotMatch(await send(), notice);
    });

    test(`${name}, ${kind}: a message that fails keeps the notice for the next one`, async () => {
      await prepare(name);
      put("# editor\n\n- Be kind.\n- Be brief.\n");
      world.failedHc = "send";
      assert.match(await send(), notice);
      world.failedHc = null;
      const message = await send();
      assert.ok(message.includes(`${change}\nNew lines:\n> - Be brief.\nRemoved lines:\n> - Be short.\n\n`));
      await finish();
      assert.doesNotMatch(await send(), notice);
    });
  }

  test(`${name}: a restart from the app forgets the version from before`, async () => {
    await prepare(name);
    put("# editor\n\n- Only this.\n", new Date(Date.now() - 1000));
    world.onHc = (args) => args[0] === "run" && startProcess();
    await changeBot(readBot("editor"), name, { model: "", effort: "", label: "" });
    assert.ok(world.hc.some(([command]) => command === "run"));
    assert.doesNotMatch(await deliveries.task.send(), notice);
  });
}

for (const [kind, { send, finish }] of Object.entries(deliveries)) {
  const expected = `${change}\nNew lines:\n> - First.\n\n`;
  const lateCourier = async () => {
    const { now } = Date;
    Date.now = () => now() + 30000;
    try {
      await courier.advance();
      Date.now = () => now() + 60000;
      await courier.advance();
    } finally {
      Date.now = now;
    }
  };
  const lastState = async () => (await query`select state from task_runs union all select state from room_deliveries`).at(-1).state;

  test(`${kind}: a change in the middle of a delivery goes with the next message`, async () => {
    put("# editor\n\n- Be kind.\n- Be short.\n- First.\n");
    const { onHc } = world;
    world.onHc = (args) => {
      if (args[0] === "send") put("# editor\n\n- Be kind.\n- Be short.\n- First.\n- Second.\n");
      onHc(args);
    };
    assert.ok((await send()).includes(expected));
    await finish();
    world.onHc = onHc;
    assert.ok((await send()).includes("New lines:\n> - Second.\n\n"));
  });

  test(`${kind}: a message that never shows up in the conversation keeps the notice`, async () => {
    put("# editor\n\n- Be kind.\n- Be short.\n- First.\n");
    const { onHc } = world;
    world.onHc = null;
    assert.ok((await send()).includes(expected));
    await lateCourier();
    assert.equal(await lastState(), "failed");
    world.onHc = onHc;
    assert.ok((await send()).includes(expected));
    await finish();
    assert.doesNotMatch(await send(), notice);
  });

  test(`${kind}: a request to read again that never shows up is sent again`, async () => {
    await query`delete from read_instructions`;
    put("# editor\n\n- Unknown.\n");
    const { onHc } = world;
    world.onHc = null;
    assert.ok((await send()).includes(readAgain));
    await lateCourier();
    world.onHc = onHc;
    assert.ok((await send()).includes(readAgain));
  });

  const endings = [
    ["a bot stopped in its own conversation before it answers", () => {}, true],
    ["a bot that worked and gave no final answer", () => line(`${claudeFolder()}/s.jsonl`, { type: "assistant", uuid: id(), timestamp: time(), message: { content: [{ type: "tool_use", id: id(), name: "Bash", input: { command: "ls" } }] } }), false],
    ["a bot that started again before the message failed", async () => {
      put("# editor\n\n- Be kind.\n- Be short.\n- First.\n", new Date());
      startProcess();
      await openApp();
    }, false],
  ];
  for (const [title, work, kept] of endings) {
    test(`${kind}: ${title} ${kept ? "keeps" : "does not repeat"} the notice`, async () => {
      put("# editor\n\n- Be kind.\n- Be short.\n- First.\n");
      assert.ok((await send()).includes(expected));
      world.bots.editor = "idle";
      await work();
      await lateCourier();
      assert.equal(await lastState(), "failed");
      const next = await send();
      assert.equal(next.includes(expected), kept);
      assert.equal(notice.test(next), kept);
    });
  }

  for (const [when, work, kept] of [["before", () => {}, true], ["after", () => conversations.claude("assistant", "Looking."), false]]) {
    test(`${kind}: stopping the bot ${when} it starts to answer ${kept ? "keeps" : "does not repeat"} the notice`, async () => {
      put("# editor\n\n- Be kind.\n- Be short.\n- First.\n");
      assert.ok((await send()).includes(expected));
      work();
      await query`update task_runs set state = 'stopping' where state = 'sent'`;
      await query`update room_deliveries set state = 'stopping' where state = 'sent'`;
      await courier.advance();
      assert.equal(await lastState(), "stopped");
      assert.ok(world.hc.some(([command]) => command === "interrupt"));
      world.bots.editor = "idle";
      assert.equal((await send()).includes(expected), kept);
    });
  }
}

test("the timer of the app records what a bot read when it started", async () => {
  await query`delete from read_instructions`;
  let tick;
  courier = new RoomCourier();
  courier.init({ ...cx, timer: { every: (_time, run) => (tick = run) } });
  tick(cx);
  await Promise.all(pending.splice(0));
  assert.equal((await query`select text from read_instructions`)[0].text, "# editor\n\n- Be kind.\n- Be short.");
});

test("another process with the same number is a new reader", async () => {
  const [{ reader }] = await query`select reader from read_instructions`;
  await query`update read_instructions set text = 'Old', reader = ${reader.replace(/-\d+$/, "-1")}`;
  assert.doesNotMatch(await deliveries.task.send(), notice);
});

test("a file over 100 KB is left out", async () => {
  put(`# editor\n${"x".repeat(100_000)}`);
  assert.doesNotMatch(await deliveries.task.send(), notice);
  await deliveries.task.finish();
  put(`# editor\n${"x".repeat(99_000)}`);
  assert.match(await deliveries.task.send(), notice);
});

test("several changes make one notice, and a change that was undone makes none", async () => {
  put("# editor\n\n- Be kind.\n- Be short.\n- One.\n");
  put("# editor\n\n- Be kind.\n- Be short.\n- One.\n- Two.\n");
  assert.ok((await deliveries.task.send()).includes("New lines:\n> - One.\n> - Two.\n\n"));
  await deliveries.task.finish();
  put("# editor\n");
  put("# editor\n\n- Be kind.\n- Be short.\n- One.\n- Two.\n");
  assert.doesNotMatch(await deliveries.task.send(), notice);
});

test("closing and opening the app keeps the version that the bot knows", async () => {
  put("# editor\n\n- Be kind.\n- Be short.\n- One.\n");
  world.shared = {};
  await saveAgent("editor", "claude");
  await openApp();
  assert.ok((await deliveries.task.send()).includes("New lines:\n> - One.\n\n"));
});

test("an old copy put back with its old date is still a change after the app opens again", async () => {
  const original = readFileSync(file(), "utf8");
  put(`${original}- One.\n`);
  await deliveries.task.send();
  await deliveries.task.finish();
  put(original, longAgo);
  await openApp();
  assert.ok((await deliveries.task.send()).includes(`${change}\nRemoved lines:\n> - One.\n\n`));
});

test("a terminal recovered in place, with the same address, is a new reader", async () => {
  put("# editor\n\n- Changed before the recovery.\n", new Date(Date.now() - 1000));
  startProcess();
  const { address } = readBot("editor");
  assert.doesNotMatch(await deliveries.task.send(), notice);
  await deliveries.task.finish();
  put("# editor\n\n- Changed before the recovery.\n- And after.\n");
  assert.equal(readBot("editor").address, address);
  assert.ok((await deliveries.task.send()).includes(`${change}\nNew lines:\n> - And after.\n\n`));
});

test("a restart that the app sees is recorded before the next change", async () => {
  world.bots.editor = "starting";
  courier.followStarts(cx);
  put("# editor\n\n- New base.\n", new Date(Date.now() - 1000));
  startProcess();
  world.bots.editor = "idle";
  courier.followStarts(cx);
  await Promise.all(pending.splice(0));
  put("# editor\n\n- New base.\n- One.\n");
  assert.ok((await deliveries.task.send()).includes(`${change}\nNew lines:\n> - One.\n\n`));
});

test("a file that changed after an unseen start asks the bot to read it again, once", async () => {
  await query`delete from read_instructions`;
  put("# editor\n\n- Unknown.\n");
  await openApp();
  assert.ok((await deliveries.task.send()).includes(`\n\n${readAgain}\n\n`));
  await deliveries.task.finish();
  assert.doesNotMatch(await deliveries.task.send(), notice);
});

test("without AGENTS.md, or without a known process, the message is the one of today", async () => {
  const before = await deliveries.task.send();
  await deliveries.task.finish();
  rmSync(file());
  const missing = await deliveries.task.send();
  await deliveries.task.finish();
  mkdirSync(file());
  const unreadable = await deliveries.task.send();
  await deliveries.task.finish();
  rmSync(file(), { recursive: true });
  put("# editor\n\n- New.\n");
  world.failedHc = "get";
  const unknown = await deliveries.task.send();
  for (const message of [missing, unreadable, unknown]) assert.equal(deliveries.task.plain(message), deliveries.task.plain(before));
});

test("a file with quotes, accents and blank lines is compared as it is", async () => {
  put("# editor\r\n\r\n\r\n- Be kind.  \r\n- Be short.\r\n");
  assert.doesNotMatch(await deliveries.task.send(), notice);
  await deliveries.task.finish();
  put("# editor\n\n- Be kind.\n- Be short.\n- Olá, 'João' \"$(x)\" 🎉\u001b[31m\n");
  assert.ok((await deliveries.task.send()).includes("New lines:\n> - Olá, 'João' \"$(x)\" 🎉[31m\n\n"));
});

test("up to 2000 characters of changed lines are shown, and more ask to read again", () => {
  const long = (length) => `# a\n${"x".repeat(length)}`;
  assert.ok(noticeBetween("# a", long(2000)).endsWith(`New lines:\n> ${"x".repeat(2000)}`));
  assert.equal(noticeBetween("# a", long(2001)), readAgain);
  assert.equal(noticeBetween(long(2001), "# a"), readAgain);
  assert.equal(noticeBetween("a\n".repeat(1200), "b\n".repeat(1200)), readAgain);
});

test("only the lines that differ are listed", () => {
  const shown = (before, after) => noticeBetween(before, after)?.split("\n").slice(1).join("|") ?? null;
  assert.equal(shown("a\nb\nc", "a\nb\nc"), null);
  assert.equal(shown("a\nb\nc", "a\nx\nc"), "New lines:|> x|Removed lines:|> b");
  assert.equal(shown("a\nb\na\nc", "a\nb\na\na\nc"), "New lines:|> a");
  assert.equal(shown("a\na", "a"), "Removed lines:|> a");
  assert.equal(shown("a\nb\nc\nd\ne", "x\nb\nd\ne\ny"), "New lines:|> x|> y|Removed lines:|> a|> c");
  assert.equal(shown("## Do\n- a\n## Never\n- b", "## Do\n## Never\n- a\n- b"), "New lines:|> - a|Removed lines:|> - a");
  assert.equal(shown("", "a"), "New lines:|> a");
  assert.equal(shown("a", ""), "Removed lines:|> a");
});

test("a database from before gains the table", async () => {
  const path = `${world.home}/botz/bots.db`;
  rmSync(path);
  const old = readFileSync(new URL("./support/old-database.js", import.meta.url), "utf8").match(/const schema = `([\s\S]*?)`;/)[1];
  assert.doesNotMatch(old, /read_instructions/);
  execFileSync("sqlite3", [path, `${old}; insert into tasks (title, details, bot, state) values ('Old', '', 'editor', 'todo');`]);
  await openApp();
  put("# editor\n\n- Be kind.\n- Be short.\n- One.\n");
  await tasks.startTask(1, "todo");
  await courier.advance();
  assert.ok(sent().at(-1).includes("New lines:\n> - One.\n\n"));
});
