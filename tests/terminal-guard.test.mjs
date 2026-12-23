import "./support/register.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
const { world } = await import("herdr");
const { TerminalGuard, showTabBefore } = await import("../mods/bots/terminal-guard.js");
const { Conversation } = await import("../mods/bots/conversation.js");

const tab = (id, name) => ({ id, name: name ?? id, named: Boolean(name) });
const guard = tab("t-guard", "No terminal");
const hidden = { space: "bots", tab: "t1", pane: "p1", terminal: "a1" };
const withTabs = (...tabs) => [{ id: "home", tabs: [] }, { id: "bots", tabs }];
let now;

beforeEach(() => {
  now = 1_000_000;
  Date.now = () => now;
  Object.assign(world, { shared: { layout: "bots" }, props: { botsRoot: "~/botz" }, bots: {}, ran: [], focused: hidden, spaces: withTabs(tab("t1")) });
});

test("a hidden terminal that would receive a paste gives its place to a tab without a terminal", () => {
  assert.equal(new TerminalGuard().follow(), true);
  const [[name, args]] = world.ran;
  assert.equal(name, "tab.new");
  assert.deepEqual([args.space, args.name, args.mod, args.props.part], ["bots", "No terminal", "bots", "offline"]);
});
test("the same tab is used again", () => {
  world.spaces = withTabs(tab("t1"), guard);
  assert.equal(new TerminalGuard().follow(), true);
  assert.deepEqual(world.ran, [["tab.select", { id: "t-guard" }]]);
});
test("while the new tab doesn't appear, no other is made", () => {
  const terminals = new TerminalGuard();
  terminals.follow();
  assert.equal(terminals.follow(), false);
  assert.equal(world.ran.length, 1);
  now += 5000;
  assert.equal(terminals.follow(), true);
  assert.equal(world.ran.length, 2);
});
test("without the space of the bots, the tab goes to the space on the screen", () => {
  world.spaces = [{ id: "home", tabs: [tab("t1")] }];
  world.focused = { ...hidden, space: "home" };
  new TerminalGuard().follow();
  assert.equal(world.ran[0][1].space, "home");
});
test("a terminal that the user sees keeps the focus, and other layouts stay as they are", () => {
  const quiet = (changes) => {
    Object.assign(world, { focused: hidden, shared: { layout: "bots" }, ran: [] }, changes);
    assert.equal(new TerminalGuard().follow(), false);
    assert.deepEqual(world.ran, []);
  };
  quiet({ focused: { ...hidden, pane: null } });
  quiet({ focused: { ...hidden, terminal: null } });
  quiet({ focused: null });
  quiet({ shared: { layout: "main" } });
});
test("the main layout opens on the tab that was there before", () => {
  world.spaces = withTabs(tab("t1"), guard);
  new TerminalGuard().follow();
  world.ran = [];
  showTabBefore();
  assert.deepEqual(world.ran, [["tab.select", { id: "t1" }]]);
  world.spaces = withTabs(guard);
  world.ran = [];
  showTabBefore();
  assert.deepEqual(world.ran, []);
});
test("the message field takes the keyboard back, only when the chat is on the screen", async () => {
  const pending = [];
  const cx = { sleep: async () => {}, spawn: (work) => pending.push(work(cx)) };
  const screen = Object.create(Conversation.prototype);
  let focused = 0;
  screen.guard = new TerminalGuard();
  screen.current = () => ({ message: { focus: () => (focused += 1) } });
  world.spaces = withTabs(tab("t1"), guard);
  const guardIn = async (view) => {
    world.shared["bots.view"] = view;
    screen.guardTerminals(cx);
    await Promise.all(pending.splice(0));
  };
  await guardIn("chat");
  assert.equal(focused, 1);
  await guardIn("board");
  assert.equal(focused, 1);
  world.focused = null;
  await guardIn("chat");
  assert.equal(focused, 1);
});
