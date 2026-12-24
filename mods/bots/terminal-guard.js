import { focused, layout, run, setShared, shared, spaces } from "herdr";

const guardName = "No terminal";
const guardText = "This tab keeps pasted text out of the terminals. Choose another tab to see one.";
const timeToAppear = 5000;
const timeToOpen = 2000;

let opened = null;

const findTab = (accepted) => spaces().flatMap((space) => space.tabs).find(accepted);

const guardTab = () => findTab((tab) => tab.named && tab.name === guardName);

function hiddenFocus() {
  if (shared("layout") !== "bots") return null;
  const focus = focused();
  return focus?.pane && focus.terminal ? focus : null;
}

const spaceForGuard = (focus) => (spaces().some((space) => space.id === "bots") ? "bots" : focus.space);

const isOpening = (address) => opened?.address === address && Date.now() < opened.until;

export function findNode(node, id) {
  if (node.id === id) return node;
  return (node.children ?? []).map((child) => findNode(child, id)).find(Boolean) ?? null;
}

const isInPanel = (address) => findNode(layout(), "computer")?.content.terminal === address;

export function showTerminal(address) {
  opened = { address, until: Date.now() + timeToOpen, isAsked: false };
  run("layout.show", { id: "panel" });
}

function focusOpened() {
  if (!opened || !isOpening(opened.address)) return;
  const focus = focused();
  if (opened.isAsked && focus?.terminal === opened.address && !focus.pane) {
    opened = null;
    return;
  }
  if (!isInPanel(opened.address)) return;
  opened = { ...opened, isAsked: true };
  run("pane.focus", { terminal: opened.address });
}

export class TerminalGuard {
  madeAt = 0;

  follow() {
    focusOpened();
    const focus = hiddenFocus();
    if (!focus || isOpening(focus.terminal)) return false;
    const guard = guardTab();
    if (!guard && Date.now() < this.madeAt + timeToAppear) return false;
    setShared("bots.tabBefore", focus.tab);
    if (guard) {
      run("tab.select", { id: guard.id });
      return true;
    }
    this.madeAt = Date.now();
    run("tab.new", { space: spaceForGuard(focus), name: guardName, mod: "bots", props: { part: "offline", text: guardText } });
    return true;
  }
}

export function showTabBefore() {
  const before = findTab((tab) => tab.id === shared("bots.tabBefore"));
  if (before) run("tab.select", { id: before.id });
}
