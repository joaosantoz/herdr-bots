import { hc } from "herdr";
import { awaitsHandoff } from "./handoff.js";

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

export const canWrite = (bot) => ["starting", "idle", "working", "done"].includes(bot.status);

export const canReceive = (bot) => canWrite(bot) && bot.status !== "starting" && !awaitsHandoff(bot.name);

export const isCommand = (text) => text.startsWith("/");

export const sendMessage = (bot, text) => hc(["send", "--json", "--", bot.address, withClosedName(text)]);
