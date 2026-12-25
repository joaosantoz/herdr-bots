import { marksOf } from "./card-fields.js";
import { reasonFor } from "./alerts.js";
import { ageOf, columns, epicsInOrder, groupsOf, noteFor, shortened, stateLabel } from "./board.js";
import { compareConversations } from "./conversations.js";
import { canWrite, groupEvents, groupTitle, isHeldByFailed, withAnswers } from "./direct-messages.js";
import { isPaused } from "./pause.js";
import { runningNote } from "./subagents-view.js";
import { labelOfColumn } from "./task-history.js";
import { columnOf } from "./tasks.js";
import { isFree, readBot } from "./team.js";
import { turnLines } from "./room-turns.js";
import { ignoredCall } from "./rooms.js";
import { uncheckedOf } from "./known-folders.js";
import { terminalWait } from "./unsent-text.js";
import { roomWaitOf } from "./waits.js";
import { phoneMarkdown, phoneTyped, withCurrentNames } from "./labels.js";
import { shownName } from "./names.js";

const mostCharacters = 200000;
const longestPreview = 120;
const longestNote = 90;

const preview = (text) => withCurrentNames(text).replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, longestPreview);

const previewOf = (last) => (last ? { text: preview(last.text), time: last.time, received: last.received, ...(last.written && { written: true }) } : null);

function inOrder(conversations) {
  const isCalm = ({ needs }) => Number(!needs);
  return conversations.toSorted((first, second) => isCalm(first) - isCalm(second) || compareConversations(first.shown, second.shown));
}

function roomNeeds(room, waiting) {
  const blocked = room.bots.find((bot) => bot.status === "blocked");
  if (blocked) return `${shownName(blocked.name)} needs you`;
  const silent = waiting.find((item) => item.kind === "answer" && item.answer.room === room.name);
  if (silent) return `${shownName(silent.bot.name)} didn't answer`;
  const call = waiting.find((item) => item.call?.place === "room" && item.call.target === room.name);
  return call ? `${shownName(call.bot.name)} needs you` : null;
}

export function stateFor({ bots, rooms, waiting }) {
  const reasons = Object.fromEntries(waiting.toReversed().map((item) => [item.bot.name, reasonFor(item)]));
  return {
    paused: isPaused(),
    bots: inOrder(bots.map((bot) => ({ shown: bot, needs: reasons[bot.name] ?? null }))).map(({ shown, needs }) => ({
      name: shown.name,
      title: shownName(shown.name),
      status: shown.status,
      action: shown.action,
      needs,
      can_write: canWrite(shown),
      last: previewOf(shown.last),
    })),
    rooms: inOrder(rooms.map((room) => ({ shown: room, needs: roomNeeds(room, waiting) }))).map(({ shown, needs }) => ({
      name: shown.name,
      members: shown.bots.map((bot) => bot.name),
      titles: shown.bots.map((bot) => shownName(bot.name)),
      needs,
      can_write: shown.bots.length > 0,
      last: previewOf(shown.last),
    })),
  };
}

const quoteFor = ({ quote }) => quote && { quote: { author: shownName(quote.author), text: preview(quote.text) } };

function itemFor(item) {
  if (item.kind !== "events") return { kind: item.kind, id: item.id, time: item.time, text: item.text, ...quoteFor(item) };
  return { kind: "steps", id: item.id, time: item.time, title: groupTitle(item), count: item.events.length, failed: item.events.some((event) => event.failed) };
}

function newest(items) {
  let space = mostCharacters;
  const first = items.findLastIndex((item) => {
    space -= (item.text ?? item.title).length;
    return space < 0;
  });
  return items.slice(Math.min(first + 1, items.length - 1));
}

const withNames = (item) => (item.text ? { ...item, text: item.kind === "reply" ? phoneMarkdown(item.text) : phoneTyped(item.text) } : item);

const outgoingFor = (messages) => messages.map((message) => {
  const { id, bot, room, text, time, state } = message;
  const wait = bot && state === "waiting" ? uncheckedOf(bot) ?? terminalWait(bot) : null;
  return { id, bot, room, text, time, state, held: isHeldByFailed(messages, message), ...(wait && { wait }) };
});

export function conversationFor(items, outgoing) {
  const shown = groupEvents(withAnswers(items)).map(itemFor);
  const kept = newest(shown);
  return { older: kept.length < shown.length, items: kept.map(withNames), outgoing: outgoingFor(outgoing) };
}

export const roomItems = (messages) => messages.map(({ id, sender, text, time, quote, ignored }) => ({ kind: sender ? "reply" : "mine", id, sender: shownName(sender), text, time, ...quoteFor({ quote }), ...(ignored && { ignored: ignored.map(ignoredCall) }) }));

const isOver = ({ state }) => ["failed", "interrupted"].includes(state);

function activityOf({ bot: name, state }) {
  const bot = readBot(name);
  if (state === "failed") return { text: `${shownName(name)} didn't answer. Try again on the Mac`, alert: true };
  if (state === "interrupted") return { text: `${shownName(name)} was stopped before it answered. Try again on the Mac`, alert: true };
  if (bot.status === "offline") return { text: `${shownName(name)} is offline. Start it on the Mac`, alert: true };
  if (bot.status === "unknown") return { text: `Say on the Mac if ${shownName(name)} is the same bot`, alert: true };
  if (bot.status === "blocked") return { text: `${shownName(name)} needs you. Open its conversation`, alert: true };
  if (bot.status === "working") return { text: `${shownName(name)} · ${bot.action ?? "Working"}`, alert: false };
  return { text: `${shownName(name)} · ${isPaused() ? "Paused" : (isFree(bot) && roomWaitOf(name)) || "Waiting"}`, alert: false };
}

export function roomFor(items, deliveries, outgoing) {
  const kept = newest(items);
  const latest = deliveries.filter((delivery, index) => deliveries.findIndex((other) => other.bot === delivery.bot && isOver(other) === isOver(delivery)) === index);
  return { older: kept.length < items.length, items: kept.map(withNames), activity: [...latest.map(activityOf), ...turnLines(deliveries).map((text) => ({ text, alert: false }))], outgoing: outgoingFor(outgoing) };
}

function cardLine(task, bot, column) {
  const note = noteFor(task, bot);
  return {
    id: task.id,
    key: task.key,
    marks: marksOf(task),
    title: task.title,
    parent: task.parent ?? null,
    bot: shownName(bot.name),
    age: ageOf(task.time),
    note: note && shortened(note, longestNote),
    alert: column === "attention" || Boolean(task.skill_problem),
    running: runningNote(task, bot),
  };
}

export function boardFor(tasks) {
  const epics = epicsInOrder(tasks.filter((task) => task.is_epic)).map(({ epic, lead, note, alert }) => ({ id: epic.id, key: epic.key, title: epic.title, parent: null, bot: shownName(lead.name), age: null, note: shortened(note, longestNote), alert, running: null }));
  const groups = groupsOf(tasks.filter((task) => !task.is_epic));
  return {
    columns: [
      ...groups.map(({ column, found }) => ({ id: column.id, label: labelOfColumn(column.id), empty: columns.find(({ id }) => id === column.id).empty, cards: found.map(({ task, bot }) => cardLine(task, bot, column.id)) })),
      ...(epics.length ? [{ id: "epics", label: "Epics", empty: "", cards: epics }] : []),
    ],
  };
}

export function cardFor(task, full) {
  const bot = readBot(task.bot);
  const alert = columnOf(task, bot) === "attention" || Boolean(task.skill_problem);
  return {
    key: task.key,
    marks: marksOf(task),
    title: full.title,
    parent: task.parent ?? null,
    bot: shownName(bot.name),
    column: stateLabel(task, bot),
    note: noteFor(task, bot),
    alert,
    details: phoneMarkdown(full.details.slice(0, mostCharacters)),
    done_when: full.done_when && phoneMarkdown(full.done_when),
    skill: full.skill,
    unfinished: Boolean(full.unfinished_answer),
    answer: phoneMarkdown((full.unfinished_answer || full.reply || "").slice(0, mostCharacters)),
  };
}
