import "./support/register.mjs";
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

const { world } = await import("herdr");
const { Questions } = await import("../mods/bots/questions.js");
const { questionCard } = await import("../mods/bots/question-card.js");
const { readBot } = await import("../mods/bots/team.js");
const { find, press, texts } = await import("gpui-kit");

const line = "─".repeat(60);
const request = (body, note = "", cursor = 0) => [line, " Bash command", "", ...body.map((text) => `   ${text}`), "", " Do you want to proceed?", ...["Yes", "Yes, and don't ask again", "No"].map((label, index) => ` ${index === cursor ? "❯" : " "} ${index + 1}. ${label}`), "", " Esc to cancel", note].join("\n");
const working = "working…";
const changed = "The request changed. Read it before you answer.";
const ignored = "The bot didn't take the answer.";

let screen;
let reads;
let enters;
let onEnter;
let pending;
let timers;
let every;
let clock;
const terminals = [];

const cx = {
  notify() {},
  sleep: async () => {},
  spawn(work) {
    const running = work(cx);
    pending.push(running);
    return running;
  },
  timer: {
    every: (_time, work) => every.push(work),
    after: (time, work) => timers.push({ at: clock + time, work }),
  },
};

beforeEach(() => {
  Object.assign(world, { shared: { "bots.agents": { editor: "claude" }, "bots.selected": "editor" }, bots: { editor: "blocked" }, hc: [], failedHc: null, notified: [], window: { visible: true }, props: { botsRoot: "~/botz" } });
  [reads, enters, pending, timers, every, clock] = [0, 0, [], [], [], clock ?? Date.now()];
  clock += 60000;
  mock.method(Date, "now", () => clock);
  screen = () => request(["ls"]);
  onEnter = () => (screen = () => working);
  world.screen = () => screen((reads += 1));
  world.onHc = ([command, ...rest]) => {
    if (command !== "keys" || !rest.includes("enter")) return;
    enters += 1;
    onEnter();
  };
});

const settle = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};
const pass = (time) => {
  clock += time;
  timers.filter(({ at }) => at <= clock).forEach(({ work }) => work(cx));
  timers = timers.filter(({ at }) => at > clock);
};
const readShown = async () => {
  every.forEach((work) => work(cx));
  await settle();
};

async function openCard() {
  const questions = new Questions(() => {});
  questions.init(cx);
  const draw = () => {
    const bot = readBot("editor");
    const question = questions.follow(bot, cx);
    return question && questionCard(bot, question, { label: "Open terminal", press() {} }, () => terminals.push(bot.name), (index, cx) => questions.answer(bot, question, index, null, cx));
  };
  draw();
  await settle();
  return { questions, draw };
}
const click = (card, id = "option-0") => {
  if (canClick(card, id)) press(card, id, cx);
};
const canClick = (card, id = "option-0") => Boolean(find(card, id)?.node.calls.some(([key]) => key === "on_click"));
const says = (card, words) => Boolean(card) && texts(card).join("\n").includes(words);
const noticeOf = (card) => [changed, ignored, "Answering…"].filter((words) => says(find(card, "question-notice"), words));

test("one click answers a request that didn't change", async () => {
  const { draw } = await openCard();
  click(draw());
  await settle();
  assert.deepEqual([enters, world.notified], [1, []]);
});

test("the card waits for the text to end, and one click answers", async () => {
  screen = (count) => request(count < 3 ? ["ls"] : ["ls", "List the files"]);
  const { draw } = await openCard();
  assert.ok(says(draw(), "List the files"));
  click(draw());
  await settle();
  assert.equal(enters, 1);
});

test("text that comes after the card shows without a click, and then one click answers", async () => {
  const { draw } = await openCard();
  screen = () => request(["ls", "List the files"]);
  await readShown();
  assert.deepEqual([says(draw(), "List the files"), noticeOf(draw()), canClick(draw())], [true, [changed], false]);
  pass(1050);
  click(draw());
  await settle();
  assert.equal(enters, 1);
});

test("a line that changes all the time outside the request doesn't stop the click", async () => {
  screen = (count) => `${count}s above\n${request(["ls"], `agent ${count}s`)}`;
  const { draw } = await openCard();
  await readShown();
  assert.deepEqual(noticeOf(draw()), []);
  click(draw());
  await settle();
  assert.equal(enters, 1);
});

test("a line that changes all the time inside the request is never answered, and the card opens the terminal", async () => {
  screen = (count) => request(["ls", `Waiting ${count}s`]);
  const { draw } = await openCard();
  for (const _click of Array(4)) {
    pass(1050);
    click(draw());
    await settle();
  }
  assert.deepEqual([enters, noticeOf(draw())], [0, [changed]]);
  press(draw(), "question-terminal", cx);
  assert.equal(terminals.pop(), "editor");
});

for (const [name, before, after] of [["command", ["rm a1"], ["rm a2"]], ["file", ["Edit file", "a.txt"], ["Edit file", "b.txt"]], ["second line of the command", ["ls"], ["ls", "rm -rf work"]]]) {
  test(`another ${name} with the same options is not answered`, async () => {
    screen = () => request(before);
    const { draw } = await openCard();
    const card = draw();
    screen = () => request(after);
    click(card, "option-1");
    await settle();
    assert.deepEqual([world.hc.filter(([command]) => command === "keys"), noticeOf(draw()), says(draw(), after.at(-1)), canClick(draw())], [[], [changed], true, false]);
    pass(1050);
    click(draw());
    await settle();
    assert.equal(enters, 1);
  });
}

test("a request that changes while the app moves to the option is not answered", async () => {
  const { draw } = await openCard();
  const { onHc } = world;
  world.onHc = (given) => {
    if (given.includes("down")) screen = () => request(["rm a2"], "", 1);
    onHc(given);
  };
  click(draw(), "option-1");
  await settle();
  assert.deepEqual([enters, noticeOf(draw())], [0, [changed]]);
});

test("a click 100 ms after the card changed does nothing, on the old drawing or on the new one", async () => {
  const { draw } = await openCard();
  const old = draw();
  screen = () => request(["rm a2"]);
  await readShown();
  const fresh = draw();
  pass(100);
  click(old);
  click(fresh);
  click(draw());
  await settle();
  assert.deepEqual([enters, canClick(draw())], [0, false]);
  pass(950);
  click(old);
  await settle();
  assert.equal(enters, 0);
  click(draw());
  await settle();
  assert.equal(enters, 1);
});

test("the second starts when the new request is drawn, not when it is read", async () => {
  const { draw } = await openCard();
  screen = () => request(["rm a2"]);
  await readShown();
  pass(5000);
  assert.equal(canClick(draw()), false);
  pass(1050);
  assert.equal(canClick(draw()), true);
});

test("a request that takes the place of another in a new turn also waits a second", async () => {
  const { draw } = await openCard();
  draw();
  world.since = { editor: 2 };
  screen = () => request(["rm a2"]);
  draw();
  await settle();
  assert.deepEqual([says(draw(), "rm a2"), canClick(draw())], [true, false]);
  delete world.since;
});

test("an Enter that the agent ignores is told, is never repeated alone, and Try again reads the request first", async () => {
  onEnter = () => {};
  const { draw } = await openCard();
  click(draw());
  assert.deepEqual([noticeOf(draw()), canClick(draw())], [["Answering…"], false]);
  await settle();
  assert.deepEqual([enters, noticeOf(draw())], [1, [ignored]]);
  await readShown();
  assert.deepEqual([enters, noticeOf(draw())], [1, [ignored]]);
  const card = draw();
  screen = () => request(["rm a2"]);
  press(card, "question-again", cx);
  await settle();
  assert.deepEqual([enters, noticeOf(draw())], [1, [changed]]);
});

test("Try again sends the same answer once", async () => {
  onEnter = () => {};
  const { draw } = await openCard();
  click(draw());
  await settle();
  onEnter = () => (screen = () => working);
  press(draw(), "question-again", cx);
  await settle();
  assert.equal(enters, 2);
});

test("two quick clicks give one answer, and the next request receives nothing", async () => {
  onEnter = () => (screen = () => request(["rm next"]));
  const { draw } = await openCard();
  const card = draw();
  click(card);
  click(card);
  await settle();
  click(card);
  click(draw());
  await settle();
  assert.deepEqual([enters, says(draw(), "rm next")], [1, true]);
});

test("a mark in a list of choices doesn't hold the next click", async () => {
  let marked = " ";
  screen = () => [line, "Which ones?", `❯ 1. [${marked}] One`, "  2. [ ] Two", "     Submit"].join("\n");
  onEnter = () => (marked = "✓");
  const { draw } = await openCard();
  click(draw());
  await settle();
  assert.deepEqual([enters, canClick(draw()), noticeOf(draw())], [1, true, []]);
});

test("the text of an answer comes back when the request changed, and stays out of the terminal", async () => {
  const { questions } = await openCard();
  const asked = questions.asked(readBot("editor"));
  let back = 0;
  screen = () => request(["rm a2"]);
  questions.answer(readBot("editor"), asked, 0, "my answer", cx, () => (back += 1));
  await settle();
  questions.answer(readBot("editor"), questions.asked(readBot("editor")), 0, "my answer", cx, () => (back += 1));
  await settle();
  assert.deepEqual([back, world.hc.filter(([command]) => ["send", "keys"].includes(command))], [2, []]);
});

test("the card is read again only while it is on the screen, once at a time", async () => {
  const { draw } = await openCard();
  draw();
  const readsOf = async () => {
    const before = reads;
    await readShown();
    return reads - before;
  };
  assert.equal(await readsOf(), 1);
  const before = reads;
  every.forEach((work) => work(cx));
  every.forEach((work) => work(cx));
  await settle();
  assert.equal(reads - before, 1);
  world.window = { visible: false };
  assert.equal(await readsOf(), 0);
  world.window = { visible: true };
  world.shared["bots.selected"] = "other";
  assert.equal(await readsOf(), 0);
  world.shared["bots.inbox"] = true;
  assert.equal(await readsOf(), 1);
  world.shared["bots.expanded"] = true;
  assert.equal(await readsOf(), 0);
  world.shared["bots.expanded"] = false;
  world.bots.editor = "working";
  assert.equal(await readsOf(), 0);
});

const choices = (rows) => [line, "Which one?", ...rows, "", "Enter to select"].join("\n");

for (const [name, before, after] of [
  ["description", ["❯ 1. One", "     Delete the cache", "  2. Two"], ["❯ 1. One", "     Delete the database", "  2. Two"]],
  ["second line", ["❯ 1. Yes", "  2. Yes, in", "     /tmp/work", "  3. No"], ["❯ 1. Yes", "  2. Yes, in", "     /Users/me", "  3. No"]],
  ["second line of the last option", ["❯ 1. No", "  2. Yes, in", "     /tmp/work"], ["❯ 1. No", "  2. Yes, in", "     /Users/me"]],
]) {
  test(`an option with another ${name} is not answered, and the card shows it`, async () => {
    screen = () => choices(before);
    const { draw } = await openCard();
    const card = draw();
    screen = () => choices(after);
    click(card);
    await settle();
    assert.deepEqual([enters, noticeOf(draw()), canClick(draw())], [0, [changed], false]);
    const words = after.find((row) => !before.includes(row)).trim();
    assert.ok(says(draw(), words));
    pass(1050);
    screen = () => choices(before);
    await readShown();
    assert.deepEqual([noticeOf(draw()), canClick(draw())], [[changed], false]);
  });
}

test("a typed answer that the bot ignores comes back", async () => {
  const { questions, draw } = await openCard();
  let back = 0;
  questions.answer(readBot("editor"), questions.asked(readBot("editor")), 0, "my answer", cx, () => (back += 1));
  await settle();
  assert.deepEqual([back, noticeOf(draw()), Boolean(find(draw(), "question-again"))], [1, [ignored], false]);
});

test("marks that change in the terminal hold the click", async () => {
  let marked = " ";
  screen = () => [line, "Which ones?", `❯ 1. [${marked}] One`, "  2. [ ] Two", "     Submit"].join("\n");
  const { draw } = await openCard();
  marked = "✓";
  await readShown();
  assert.deepEqual([noticeOf(draw()), canClick(draw())], [[changed], false]);
});

test("the same request again, right after the answer, waits a second", async () => {
  const { draw } = await openCard();
  click(draw());
  await settle();
  screen = () => request(["ls"]);
  await readShown();
  click(draw());
  await settle();
  assert.deepEqual([enters, canClick(draw())], [1, false]);
  pass(1050);
  assert.equal(canClick(draw()), true);
});

test("an arrow that the bot ignores is told as an answer not taken", async () => {
  const { draw } = await openCard();
  click(draw(), "option-1");
  await settle();
  assert.deepEqual([enters, noticeOf(draw())], [0, [ignored]]);
});

test("a new turn that takes long to read still waits a second", async () => {
  const { draw } = await openCard();
  draw();
  world.since = { editor: 3 };
  screen = () => {
    clock += 600;
    return request(["rm a2"]);
  };
  draw();
  await settle();
  assert.equal(canClick(draw()), false);
  delete world.since;
});

test("a change on the screen costs one reading, and a moment without the request keeps the card", async () => {
  const { draw } = await openCard();
  screen = () => working;
  const before = reads;
  await readShown();
  assert.deepEqual([reads - before, canClick(draw())], [1, true]);
  screen = () => request(["rm a2"]);
  await readShown();
  assert.deepEqual([reads - before, noticeOf(draw())], [2, [changed]]);
});
