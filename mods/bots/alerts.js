import { exec, notify, shared, window } from "herdr";
import { beginningOf, cleaned } from "./requests.js";
import { roomMembers } from "./rooms.js";
import { mayStillRestart } from "./silent-starts.js";
import { readBot, selectedBot, selectedRoom } from "./team.js";
import { unreadTerminals } from "./unsent-text.js";
import { inboxCovers, isInboxOpen, isTerminalExpanded, openView } from "./views.js";
import { shownName } from "./names.js";

const timeToTell = 60000;
const longestName = 40;
const mostLines = 4;
const script = ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv)", "end run"].flatMap((line) => ["-e", line]);

const keyOf = (item) => `${item.id} ${item.since}`;

const hasExactStart = (item) => ["question", "finished", "terminal"].includes(item.kind);

const longUnread = () => unreadTerminals().filter(({ since, lookedAt }) => lookedAt - since >= timeToTell).map(({ name, since }) => ({ kind: "terminal", id: `terminal-${name}`, bot: readBot(name), since })).filter(({ bot }) => !bot.hidesBox);

export const alertsAreOn = () => shared("bots.alerts") !== false;

export function reasonFor({ kind, bot, task }) {
  if (kind === "question" && bot.hidesBox) return "has a screen open in its terminal that waits for you";
  if (kind === "question") return "needs a permission or an answer";
  if (kind === "call") return "needs you";
  if (kind === "finished") return "finished a task";
  if (kind === "terminal") return "waits: the text box in its terminal isn't visible";
  if (kind === "returned") return "came back: is it the same bot or a new one?";
  if (kind === "answer") return "didn't answer in a room";
  if (task.plan) return "has a plan to review";
  if (task.unfinished_answer) return "has a task that needs you";
  if (task.run_state === "failed") return "didn't finish a task";
  if (bot.status === "offline") return "is offline and has a task";
  return "has a task that needs you";
}

function isOnScreen({ kind, bot, answer, call }) {
  if (!window()?.visible) return false;
  if (isTerminalExpanded()) return ["question", "terminal"].includes(kind) && selectedBot() === bot.name;
  if (isInboxOpen() && !["finished", "terminal"].includes(kind)) return true;
  if (inboxCovers()) return false;
  const view = openView();
  if (view === "board") return kind === "task" || kind === "finished" || call?.place === "card";
  if (view !== "chat") return false;
  if (call?.place === "card") return false;
  if (call?.place === "room") return selectedRoom() === call.target;
  if (kind === "answer") return selectedRoom() === answer.room;
  if (selectedRoom()) return ["question", "terminal"].includes(kind) && roomMembers(selectedRoom()).includes(bot.name);
  return selectedBot() === bot.name;
}

function lineFor(item) {
  return `${beginningOf(cleaned(shownName(item.bot.name)).replace(/\s+/g, " "), longestName)} ${reasonFor(item)}`;
}

async function send(items) {
  const title = items.length > 1 ? `Herdr bots (${items.length})` : "Herdr bots";
  const others = items.length - mostLines;
  const body = [...items.slice(0, mostLines).map(lineFor), ...(others > 0 ? [`and ${others} more`] : [])].join("\n");
  try {
    const result = await exec("osascript", [...script, "--", title, body]);
    if (result.code !== 0) throw new Error(result.stderr);
  } catch {
    notify({ title, body });
  }
}

export class Alerts {
  constructor(waiting) {
    this.waiting = waiting;
    this.startedAt = Date.now();
    this.known = null;
    this.arrived = [];
  }

  isNew(item) {
    return !this.known.has(keyOf(item)) && (!hasExactStart(item) || item.since > this.startedAt);
  }

  follow(cx, botOf) {
    this.waiting.follow(cx);
    if (!this.waiting.loaded) return;
    const items = [...this.waiting.items(botOf), ...this.waiting.finished, ...longUnread()].filter((item) => item.kind !== "question" || !mayStillRestart(item.bot));
    this.known ??= new Set(items.filter((item) => !hasExactStart(item)).map(keyOf));
    const fresh = items.filter((item) => this.isNew(item));
    const missed = fresh.filter((item) => alertsAreOn() && !isOnScreen(item));
    fresh.filter((item) => !missed.includes(item)).forEach((item) => this.known.add(keyOf(item)));
    const settled = missed.some((item) => this.arrived.includes(keyOf(item)));
    this.arrived = missed.map(keyOf);
    if (!settled) return;
    this.arrived.forEach((key) => this.known.add(key));
    cx.spawn(() => send(missed));
  }
}
