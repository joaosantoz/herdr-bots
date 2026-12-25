import { hc } from "herdr";
import { hold, release } from "./bot-lock.js";
import { awaitsHandoff } from "./handoff.js";
import { uncheckedOf } from "./known-folders.js";
import { splitResult } from "./task-result.js";
import { readBot } from "./team.js";
import { canSendTo, terminalWait } from "./unsent-text.js";
import { shownName } from "./names.js";

const timeToStart = 5000;

const endsWithName = /(?:^|\s)@\S+$/;

const withClosedName = (text) => (endsWithName.test(text) ? `${text} ` : text);

export const withAnswers = (items) => items.flatMap((item) => (item.answer ? [{ ...item, detail: "" }, { ...item.answer, text: splitResult(item.answer.text).text }] : [item]));

export function groupEvents(items) {
  return items.reduce((groups, item) => {
    const last = groups.at(-1);
    if (item.kind !== "event") return [...groups, item];
    if (last?.kind !== "events" || item.switched || last.events[0].switched) return [...groups, { kind: "events", id: `group-${item.id}`, time: item.time, events: [item] }];
    return [...groups.slice(0, -1), { ...last, events: [...last.events, item] }];
  }, []);
}

const sender = /^(?:\S+ )?(\S+)$/;

const messageTo = /^Message to (\S+)$/;

export function eventTitle({ title, message }) {
  const recipient = title.match(messageTo)?.[1];
  if (recipient) return `Message to ${shownName(recipient)}`;
  const folder = message?.from.match(sender)?.[1];
  return folder && title.endsWith(folder) ? `${title.slice(0, -folder.length)}${shownName(folder)}` : title;
}

export const groupTitle = (group) => eventTitle(group.events.findLast((item) => item.detail || item.answer) ?? group.events[0]);

export const isHeldByFailed = (messages, message) => message.state === "waiting" && messages.slice(0, messages.indexOf(message)).some((earlier) => earlier.state === "failed");

export function shownState(name, messages, message) {
  if (isHeldByFailed(messages, message)) return "held";
  const wait = ["waiting", "sending"].includes(message.state) ? uncheckedOf(name) ?? terminalWait(name) : null;
  return wait ?? message.state;
}

export const canWrite = (bot) => Boolean(bot.hidesBox) || ["starting", "idle", "working", "done"].includes(bot.status);

export const canReceive = (bot) => canWrite(bot) && !bot.hidesBox && bot.status !== "starting" && !awaitsHandoff(bot.name);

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
