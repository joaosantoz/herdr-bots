import { hc } from "herdr";
import { hold, release } from "./bot-lock.js";
import { awaitsHandoff } from "./handoff.js";
import { readBot } from "./team.js";
import { canSendTo } from "./unsent-text.js";
import { waitsForText } from "./waits.js";

const timeToStart = 5000;

const endsWithName = /(?:^|\s)@\S+$/;

const withClosedName = (text) => (endsWithName.test(text) ? `${text} ` : text);

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

export function groupEvents(items) {
  return items.reduce((groups, item) => {
    const last = groups.at(-1);
    if (item.kind !== "event") return [...groups, item];
    if (last?.kind !== "events" || item.switched || last.events[0].switched) return [...groups, { kind: "events", id: `group-${item.id}`, time: item.time, events: [item] }];
    return [...groups.slice(0, -1), { ...last, events: [...last.events, item] }];
  }, []);
}

export const groupTitle = (group) => (group.events.findLast((item) => item.detail) ?? group.events[0]).title;

export function withoutRecorded(messages, items) {
  const recorded = items.filter((item) => item.kind === "mine");
  return messages.filter((message) => {
    if (!message.sentAt) return true;
    const index = recorded.findIndex((item) => singleSpaced(item.text) === singleSpaced(message.text) && Date.parse(item.time) >= Math.floor(message.sentAt / 1000) * 1000);
    if (index < 0) return true;
    recorded.splice(index, 1);
    return false;
  });
}

export const isHeldByFailed = (messages, message) => message.state === "waiting" && messages.slice(0, messages.indexOf(message)).some((earlier) => earlier.state === "failed");

export function shownState(name, messages, message) {
  if (isHeldByFailed(messages, message)) return "held";
  return ["waiting", "sending"].includes(message.state) && waitsForText(name) ? "text" : message.state;
}

export const canWrite = (bot) => ["starting", "idle", "working", "done"].includes(bot.status);

export const canReceive = (bot) => canWrite(bot) && bot.status !== "starting" && !awaitsHandoff(bot.name);

export const isCommand = (text) => text.startsWith("/");

export function reserveBot(name) {
  const bot = readBot(name);
  const turn = canReceive(bot) ? hold(name) : null;
  return turn && { ...bot, turn };
}

export async function sendUnlessTextWaits(bot, text, begin = () => {}) {
  const isClear = await canSendTo(bot).catch((error) => {
    release(bot.turn);
    throw error;
  });
  if (isClear) {
    begin();
    return sendMessage(bot, text);
  }
  release(bot.turn);
  return null;
}

async function sendMessage(bot, text) {
  try {
    return await hc(["send", "--json", "--", bot.address, withClosedName(text)]);
  } finally {
    release(bot.turn, timeToStart);
  }
}
