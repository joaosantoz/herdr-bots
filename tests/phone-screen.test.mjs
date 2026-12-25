import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { element, kept, mac, open, pause, poll, press, reloadPage, send, startPage, type } from "./support/browser.mjs";

const content = element("content");
const room = (name) => ({ name, members: ["ana", "bia"], needs: null, can_write: true, last: null });
const card = (id) => ({ id, title: `card ${id}`, bot: "ana", age: "1m", note: null });
const column = (id, ...cards) => ({ id, label: id, empty: "Nothing", cards });
const board = (...asking) => ({ columns: [column("backlog"), column("todo", card(1), card(2)), column("doing"), column("attention", ...asking), column("done")] });
const titles = () => content.all("card-title").map((title) => title.textContent);

await startPage(readFileSync);

beforeEach(async () => {
  localStorage.setItem("messages", "[]");
  Object.assign(mac, { state: { paused: false, bots: [{ name: "ana", status: "idle", needs: null, can_write: true, last: null }], rooms: [room("team")] }, posts: [], answer: () => [200, { received: true }] });
  mac.views = { "room:team": { older: false, items: [], outgoing: [], activity: [] }, "board:": board(), "card:1": { title: "card 1", bot: "ana", column: "To do" } };
  await open("bots");
  await poll();
});

test("the board stays in the column that the user reads when a bot asks for something", async () => {
  await open("board");
  assert.deepEqual(titles(), ["card 1", "card 2"]);
  mac.views["board:"] = board(card(9));
  await poll();
  assert.deepEqual(titles(), ["card 1", "card 2"]);
});

test("a message of the user shows who it quotes, above its text", async () => {
  mac.views["room:team"] = { older: false, items: [{ kind: "mine", id: 1, time: "2026-12-23T10:00:00Z", text: "do it", quote: { author: "ana", text: "<b>the</b> plan" } }, { kind: "mine", id: 2, time: "2026-12-23T10:01:00Z", text: "plain" }], outgoing: [], activity: [] };
  await open("room/team");
  await poll();
  const [first, second] = content.all("bubble");
  assert.equal(first.textContent, "ana|<b>the</b> plan|do it");
  assert.equal(second.textContent, "plain");
  assert.equal(content.all("quote").length, 1);
});

test("an answer shows under its text whom it didn't call", async () => {
  mac.views["room:team"] = { older: false, items: [{ kind: "reply", id: 1, sender: "ana", time: "2026-12-23T10:00:00Z", text: "done", ignored: ["bia wasn't called"] }, { kind: "reply", id: 2, sender: "bia", time: "2026-12-23T10:01:00Z", text: "ok" }], outgoing: [], activity: [] };
  await open("room/team");
  await poll();
  assert.deepEqual(content.all("steps").map((line) => line.textContent), ["bia wasn't called"]);
});

test("going back from a card returns to the same place of the board", async () => {
  await open("board");
  content.scrollTop = 900;
  await press(content.all("card")[0]);
  assert.equal(content.all("card-name")[0].textContent, "card 1");
  await press(element("back"));
  assert.equal(content.scrollTop, 900);
});

test("a new answer from the Mac doesn't replace what the finger is on", async () => {
  await open("board");
  const [row] = content.all("card");
  window.dispatchEvent(new Event("pointerdown"));
  mac.views["board:"] = board(card(9));
  await poll();
  assert.equal(content.all("card")[0], row);
  window.dispatchEvent(new Event("pointerup"));
  await pause(120);
  assert.notEqual(content.all("card")[0], row);
});

test("the menu of names completes the message, which goes to the room", async () => {
  await open("room/team");
  type("look @b");
  assert.deepEqual(element("mentions").all("mention").map((option) => option.textContent), ["@bia"]);
  await press(element("mentions").all("mention")[0]);
  assert.equal(element("message").value, "look @bia ");
  assert.equal(element("mentions").hidden, true);
  await send(`${element("message").value}please`);
  const [[path, message]] = mac.posts;
  assert.deepEqual([path, message.room, message.bot, message.text], ["/api/messages", "team", undefined, "look @bia please"]);
});

test("the room shows the names of its bots, and the menu finds one by its folder and writes its name", async () => {
  mac.state.rooms = [{ ...room("team"), titles: ["ana", "poppy"] }];
  await poll();
  await open("room/team");
  assert.equal(element("subtitle").textContent, "ana, poppy");
  type("look @bi");
  assert.deepEqual(element("mentions").all("mention").map((option) => option.textContent), ["@poppy"]);
  await press(element("mentions").all("mention")[0]);
  assert.equal(element("message").value, "look @poppy ");
  type("");
});

test("a direct conversation has no menu of names", async () => {
  mac.views["bot:ana"] = { older: false, items: [], outgoing: [] };
  await open("bot/ana");
  type("look @b");
  assert.equal(element("mentions").hidden, true);
  type("");
});

test("each conversation keeps its own draft", async () => {
  await open("room/team");
  type("for the room");
  await open("bot/ana");
  assert.equal(element("message").value, "");
  await open("room/team");
  assert.equal(element("message").value, "for the room");
  type("");
});

for (const [name, answer, label] of [
  ["refused", [409, { problem: "no_room" }], /Not sent\. This room no longer exists/],
  ["received", [200, { received: true }], /May not have arrived/],
]) {
  test(`a ${name} message to a room that is gone stays on the phone until the user removes it`, async () => {
    mac.answer = () => answer;
    await open("room/team");
    await send("important");
    mac.state.rooms = [room("crew")];
    await open("rooms");
    await poll();
    const [lost] = content.all("bot");
    assert.match(lost.textContent, /team.*It has a message of yours/);
    await press(lost);
    assert.match(content.textContent, /important/);
    assert.match(content.textContent, label);
    await press(content.all("again").find((button) => button.textContent === "Remove"));
    assert.deepEqual(kept(), []);
    assert.doesNotMatch(content.textContent, /important/);
  });
}

test("a held message says why, and only the failed one can be sent again or removed", async () => {
  const message = (id, text, more) => ({ id, bot: "ana", text, time: Date.now(), ...more });
  mac.views["bot:ana"] = { older: false, items: [], outgoing: [message("one", "first", { state: "failed", held: false }), message("two", "second", { state: "waiting", held: true })] };
  await open("bot/ana");
  await poll();
  assert.match(content.textContent, /second\|[^|]+\|Waits for the message above, which may not have arrived/);
  assert.deepEqual(content.all("again").map((button) => button.textContent), ["Send again", "Remove"]);
});

test("a failed message sent again keeps its place, also after the Mac refuses it, and Remove takes both out", async () => {
  const message = (id, text, more) => ({ id, bot: "ana", text, time: Date.now(), ...more });
  mac.views["bot:ana"] = { older: false, items: [], outgoing: [message("one", "first", { state: "failed", held: false }), message("two", "second", { state: "waiting", held: true })] };
  await open("bot/ana");
  await poll();
  const again = (label) => content.all("again").find((button) => button.textContent === label);
  const shownTexts = () => content.all("bubble").map((bubble) => bubble.textContent);
  mac.answer = () => [409, { problem: "cannot_write" }];
  await press(again("Send again"));
  assert.deepEqual(shownTexts(), ["first", "second"]);
  mac.answer = () => [200, { received: true }];
  await press(again("Send again"));
  assert.deepEqual(mac.posts.map(([, post]) => [post.text, post.replaces]), [["first", "one"], ["first", "one"]]);
  assert.deepEqual(shownTexts(), ["first", "second"]);
  mac.views["bot:ana"].outgoing.push(message(kept()[0].id, "first", { state: "waiting", held: true }));
  await poll();
  assert.deepEqual(shownTexts(), ["first", "second"]);
  localStorage.setItem("messages", "[]");
  mac.views["bot:ana"].outgoing.pop();
  mac.answer = (path) => (path.endsWith("remove") ? [200, {}] : [409, { problem: "cannot_write" }]);
  await poll();
  await press(again("Send again"));
  mac.posts.length = 0;
  await press(again("Remove"));
  assert.deepEqual(mac.posts, [["/api/messages/remove", { id: "one" }]]);
  assert.deepEqual(shownTexts(), ["second"]);
});

test("an address that can't be read opens the bots", async () => {
  await open("room/%E0%A4%A");
  assert.equal(element("title").textContent, "Bots");
});

test("every message shows its time, and a line divides the days", async () => {
  const at = (daysAgo, minutes) => {
    const date = new Date();
    date.setDate(date.getDate() - daysAgo);
    date.setHours(9, minutes, 0, 0);
    return date.toISOString();
  };
  const hour = (time) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const items = [{ kind: "mine", id: "1", time: at(1, 5), text: "one" }, { kind: "reply", id: "2", time: at(1, 6), text: "two", sender: "ana" }, { kind: "reply", id: "3", time: at(0, 7), text: "three" }];
  mac.views["room:team"] = { older: false, items, outgoing: [], activity: [] };
  await open("room/team");
  assert.deepEqual(content.all("when").map(({ textContent }) => textContent), ["Yesterday", "Today"]);
  assert.deepEqual(content.all("time").map(({ textContent }) => textContent), items.map(({ time }) => hour(time)));
  assert.ok(content.all("time").every(({ title }) => title.includes(String(new Date().getFullYear())) || new Date().getMonth() === 0));
});

test("the name of a bot in a message is a label with its name of today, and a tap opens the bot", async () => {
  const text = (words) => words.replaceAll("@ana", "\ue000ana\ue001@poppy\ue002");
  mac.views["room:team"] = { older: false, items: [{ kind: "mine", id: 1, time: "2026-12-23T10:00:00Z", text: text("ask @ana now") }, { kind: "reply", id: 2, sender: "bia", time: "2026-12-23T10:01:00Z", text: text("**@ana** and @ana, not `@ana`") .replace(/`[^`]*`/, "`@ana`") }], outgoing: [], activity: [] };
  await open("room/team");
  await poll();
  const labels = content.all("bot-name");
  assert.deepEqual(labels.map((label) => label.textContent), ["@poppy", "@poppy", "@poppy"]);
  assert.equal(content.all("bubble")[0].textContent.replaceAll("|", ""), "ask @poppy now");
  await press(labels[1]);
  assert.equal(location.hash.replace("#", ""), "bot/ana");
});

test("text not sent is still there after a reload, one for each conversation, and a sent message leaves none", async () => {
  await open("room/team");
  type("for the room");
  await open("bot/ana");
  type("for ana");
  await reloadPage(readFileSync);
  assert.equal(element("message").value, "for ana");
  await send("for ana");
  await open("room/team");
  assert.equal(element("message").value, "for the room");
  await reloadPage(readFileSync);
  await open("bot/ana");
  assert.equal(element("message").value, "");
});

test("a phone without access keeps no text", async () => {
  await open("room/team");
  type("private");
  mac.isLocked = true;
  await poll();
  assert.equal(element("pairing").hidden, false);
  assert.doesNotMatch(localStorage.getItem("drafts"), /private/);
  mac.isLocked = false;
});

test("the message field has the height of its text after a reload inside a conversation", async () => {
  Object.defineProperty(element("message"), "scrollHeight", { configurable: true, get: () => (element("composer").hidden ? 0 : 88) });
  await open("room/team");
  element("composer").hidden = true;
  await reloadPage(readFileSync);
  await poll();
  assert.equal(element("composer").hidden, false);
  assert.equal(element("message").style.height, "88px");
  delete element("message").scrollHeight;
});

const answer = async (text) => {
  mac.views["room:team"] = { older: false, items: [{ kind: "reply", id: 1, sender: "ana", time: "2026-12-23T10:00:00Z", text }], outgoing: [], activity: [] };
  await open("bots");
  await open("room/team");
  await poll();
  return content.all("reply")[0].children;
};
const named = (nodes, name) => nodes.filter((node) => typeof node !== "string").flatMap((node) => [...(node.name === name ? [node] : []), ...named(node.children, name)]);
const shapes = (nodes) => nodes.map((node) => [node.className || node.name, node.textContent]);

test("a title, a list, a quote and a line show without their marks, also without an empty line between them", async () => {
  const found = await answer("## Result\nAll done\n- one\n  more of one\n  - nested\n2. two\n> said\n> twice\n---\nend");
  assert.deepEqual(shapes(found), [["h3", "Result"], ["p", "All done"], ["item", "•|one\nmore of one"], ["item", "•|nested"], ["item", "2.|two"], ["blockquote", "said\ntwice"], ["hr", ""], ["p", "end"]]);
  assert.deepEqual(found.filter(({ className }) => className === "item").map(({ style }) => style.paddingLeft), ["0px", "16px", "0px"]);
});

test("a link opens in a new tab, and only http and https are links", async () => {
  const found = await answer("[the page](https://a.test/x_(y)) and https://b.test/z?q=1, (https://c.test/w). **https://d.test** [bad](javascript:alert(1)) `https://code.test`");
  const links = named(found, "a");
  assert.deepEqual(links.map(({ href, textContent }) => [href, textContent]), [["https://a.test/x_(y)", "the page"], ["https://b.test/z?q=1", "https://b.test/z?q=1"], ["https://c.test/w", "https://c.test/w"], ["https://d.test", "https://d.test"]]);
  assert.ok(links.every(({ target, rel }) => target === "_blank" && rel === "noopener noreferrer"));
  assert.match(found[0].textContent, /\[bad\]\(javascript:alert\(1\)\)/);
  assert.deepEqual(named(found, "code").map(({ textContent }) => textContent), ["https://code.test"]);
});

test("a table has rows and cells, and a line with a bar alone is text", async () => {
  const found = await answer("Times:\n| Bot | Time |\n|---|:-:|\n| ana | **1** s |\n| a \\| b | 2 |\n\none | two");
  assert.deepEqual(found.map(({ name }) => name), ["p", "div", "p"]);
  const cells = named(found, "tr").map((row) => row.children.map((cell) => [cell.name, cell.textContent]));
  assert.deepEqual(cells, [[["th", "Bot"], ["th", "Time"]], [["td", "ana"], ["td", "1| s"]], [["td", "a | b"], ["td", "2"]]]);
  assert.equal(found[2].textContent, "one | two");
});

test("code keeps its text, also inside a list, and nothing in it is formatted", async () => {
  const found = await answer("- run\n  ```sh\n  # not a title\n  ls | wc\n  ```\n- then");
  assert.deepEqual(shapes(found), [["item", "•|run"], ["pre", "  # not a title\n  ls | wc"], ["item", "•|then"]]);
});

const question = (id = "q1", more = {}) => ({ id, text: "Which color?", options: [{ label: "Red", description: "Strong", checked: null, free: false }, { label: "Type something else", description: "", checked: null, free: true }], ...more });
async function asked(view) {
  mac.state.bots = [{ name: "ana", status: "blocked", needs: "needs you", can_write: false, last: null }];
  mac.views["bot:ana"] = { older: false, items: [], outgoing: [], answered: null, ...view };
  await open("bots");
  await open("bot/ana");
  await poll();
}
const options = () => content.all("option");
const failures = () => content.all("failed").map(({ textContent }) => textContent);

test("a question is answered with a tap, once, and the page waits for the Mac", async () => {
  await asked({ question: question() });
  assert.deepEqual([content.all("asked")[0].textContent, options().map(({ textContent }) => textContent)], ["Which color?", ["Red|Strong"]]);
  const [red] = options();
  await press(red);
  await press(red);
  assert.deepEqual(mac.posts.map(([path, { bot, question: id, option, text }]) => [path, bot, id, option, text]), [["/api/answers", "ana", "q1", 0, undefined]]);
  assert.equal(options()[0].disabled, true);
  mac.views["bot:ana"] = { ...mac.views["bot:ana"], question: question("q2"), answered: { id: mac.posts[0][1].id, outcome: "changed" } };
  await poll();
  assert.equal(options()[0].disabled, false);
  assert.match(failures()[0], /The question changed/);
});

test("another answer goes to the question and not as a message, and comes back if it was not given", async () => {
  await asked({ question: question() });
  assert.equal(element("message").disabled, false);
  await send("green");
  assert.deepEqual(mac.posts.map(([path, { option, text }]) => [path, option, text]), [["/api/answers", 1, "green"]]);
  assert.deepEqual(kept(), []);
  mac.views["bot:ana"] = { ...mac.views["bot:ana"], answered: { id: mac.posts[0][1].id, outcome: "ignored" } };
  await poll();
  assert.equal(element("message").value, "green");
  type("");
});

test("a bot that waits for a permission can't be answered nor written to", async () => {
  await asked({ question: null });
  assert.equal(options().length, 0);
  assert.equal(element("message").disabled, true);
  assert.match(element("unavailable").textContent, /Give it on the Mac/);
});

test("an answer without a word from the Mac for 45 seconds is in doubt, and the notice goes away with the conversation", async () => {
  await asked({ question: question("q1", { options: [question().options[0]] }) });
  assert.deepEqual([element("message").disabled, element("message").placeholder], [true, ""]);
  await press(options()[0]);
  await poll();
  assert.deepEqual(failures(), []);
  const now = Date.now;
  Date.now = () => now() + 46_000;
  await poll();
  Date.now = now;
  assert.match(failures()[0], /Can't tell if your answer arrived/);
  await open("bots");
  await open("bot/ana");
  await poll();
  assert.deepEqual(failures(), []);
});
