import { div } from "gpui-kit";
import { setShared, shared } from "herdr";
import { showView, toggleInbox } from "./views.js";

const chords = {
  previous: ["cmd-shift-up"],
  next: ["cmd-shift-down"],
  inbox: ["cmd-shift-i"],
  board: ["cmd-shift-o"],
  search: ["cmd-shift-f"],
  stop: ["cmd-shift-.", "cmd->"],
};

const inMessage = ["previous", "next", "stop"];

const bind = (names, contexts, prefix) => names.flatMap((name) => chords[name].flatMap((keystroke) =>
  contexts.map((context) => ({ keystroke, action: `${prefix}_${name}`, context }))));

const bindings = [...bind(Object.keys(chords), ["BotsKeys", "BotsKeys > Input"], "bots"), ...bind(inMessage, ["BotsMessage > Input"], "bots_message")];

export const onScreen = { stop: null, message: false };

function ask(name, cx) {
  setShared("bots.shortcut", { name, from: shared("bots.selected"), at: Date.now(), turn: Math.random() });
  cx.notify();
}

export function messageKeys(message, child) {
  onScreen.message = true;
  const element = div().w_full().key_context("BotsMessage").child(child);
  return inMessage.reduce((wrapped, name) => wrapped.on_action(`bots_message_${name}`, (_event, cx) => {
    if (name !== "stop" && message.value()) return cx.propagate();
    return ask(name, cx);
  }), element);
}

const freshFor = 1000;
const leavesTheScreen = ["previous", "next", "board"];

export function hasJustLeft() {
  const asked = shared("bots.shortcut");
  return Boolean(asked) && leavesTheScreen.includes(asked.name) && Date.now() - asked.at <= freshFor;
}

export class Requests {
  constructor() {
    this.seen = shared("bots.shortcut")?.turn;
  }

  take(names) {
    const asked = shared("bots.shortcut");
    if (!asked || asked.turn === this.seen) return null;
    this.seen = asked.turn;
    const isStale = Date.now() - asked.at > freshFor || asked.from !== shared("bots.selected");
    return !isStale && names.includes(asked.name) ? asked.name : null;
  }
}

export class Shortcuts {
  init(cx) {
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => cx.bind_keys(bindings));
  }

  wrap(part, child) {
    const root = div().id(`keys-${part}`).size_full().key_context("BotsKeys").track_focus(this.handle).child(child);
    return Object.keys(chords).reduce((element, name) => element.on_action(`bots_${name}`, (_event, cx) => this.press(name, cx)), root);
  }

  press(name, cx) {
    if (name === "inbox") return toggleInbox();
    if (name === "board") {
      ask(name, cx);
      return showView("board");
    }
    if (name === "search") return ask(name, cx);
    if (!this.handle.is_focused()) return cx.propagate();
    return ask(name, cx);
  }
}
