import { awaitsHandoff } from "./handoff.js";
import { shownName } from "./names.js";
import { longestTurn } from "./rooms.js";
import { isFree, readBot } from "./team.js";
import { isHeldByText } from "./unsent-text.js";
import { roomWaitOf } from "./waits.js";

const timeToAskAgain = 5000;
const longestTry = 10000;
const absentStates = ["offline", "blocked", "unknown"];

const isAbsent = (name) => absentStates.includes(readBot(name).status);

export const absentBots = (names) => names.filter(isAbsent);

const isReady = (name) => isFree(readBot(name)) && !awaitsHandoff(name) && !isHeldByText(name);

const holdsTurn = ({ bot, state, sent_at: sentAt }) => ["sending", "sent"].includes(state) && Date.now() - Date.parse(sentAt) < longestTurn && !isAbsent(bot);

const isSameTurn = (first, second) => first.kind === "room" && second.kind === "room" && first.room === second.room && first.turn === second.turn;

export class RoomTurns {
  constructor() {
    this.tries = new Map();
    this.refusals = new Map();
  }

  begin({ id }) {
    this.tries.set(id, Date.now());
  }

  end({ id }, isSent) {
    this.tries.delete(id);
    this.refusals.delete(id);
    if (!isSent) this.refusals.set(id, Date.now());
  }

  isTrying({ id }) {
    return Date.now() - (this.tries.get(id) ?? 0) < longestTry;
  }

  refusedAt({ id }) {
    const time = this.refusals.get(id) ?? 0;
    return Date.now() - time < timeToAskAgain ? time : 0;
  }

  compare(first, second) {
    return this.refusedAt(first) - this.refusedAt(second) || first.place - second.place || first.id - second.id;
  }

  allows(delivery, open, next) {
    if (delivery.kind !== "room" || delivery.state !== "waiting" || !isReady(delivery.bot)) return true;
    const others = open.filter((other) => other.id !== delivery.id && isSameTurn(other, delivery));
    if (others.some((other) => holdsTurn(other) || (other.state === "waiting" && this.isTrying(other)))) return false;
    const rivals = next.filter((other) => other.id !== delivery.id && isSameTurn(other, delivery) && other.state === "waiting" && isReady(other.bot));
    return rivals.every((other) => this.compare(delivery, other) < 0);
  }
}

function reasonToPass(name) {
  const { status } = readBot(name);
  if (status === "offline") return "offline";
  if (status === "blocked") return "needs you";
  if (status === "unknown") return "same bot or a new one?";
  if (isHeldByText(name)) return (roomWaitOf(name) ?? "text not sent in its terminal").replace(/^Waiting: /, "");
  return isFree(readBot(name)) ? null : "busy";
}

const isLate = ({ sent_at: sentAt }) => Date.now() - Date.parse(sentAt) >= longestTurn;

function lineOf(deliveries) {
  const answering = deliveries.filter(({ state }) => ["sending", "sent"].includes(state));
  const waiting = deliveries.filter(({ state }) => state === "waiting").toSorted((first, second) => first.place - second.place || first.id - second.id);
  const passed = [
    ...answering.filter((delivery) => isAbsent(delivery.bot) || isLate(delivery)).map((delivery) => ({ name: delivery.bot, reason: isAbsent(delivery.bot) ? reasonToPass(delivery.bot) : "takes more than 2 minutes" })),
    ...waiting.map(({ bot }) => ({ name: bot, reason: reasonToPass(bot) })).filter(({ reason }) => reason),
  ];
  const isPassed = ({ bot }) => passed.some(({ name }) => name === bot);
  const now = answering.filter((delivery) => !isPassed(delivery)).map(({ bot }) => shownName(bot));
  const next = waiting.filter((delivery) => !isPassed(delivery)).map(({ bot }) => shownName(bot));
  if (!now.length && !next.length) return null;
  return [
    now.length && `${now.join(", ")} ${now.length === 1 ? "answers" : "answer"} now`,
    next.length && `Next: ${next.join(", ")}`,
    passed.length && `Passed over for now: ${passed.map(({ name, reason }) => `${shownName(name)} (${reason})`).join(", ")}`,
  ].filter(Boolean).join(". ");
}

export function turnLines(deliveries) {
  const open = deliveries.filter(({ state }) => ["waiting", "sending", "sent"].includes(state));
  const turns = [...new Set(open.map(({ turn }) => turn))].map((turn) => open.filter((delivery) => delivery.turn === turn));
  return turns.filter((found) => found.length > 1).map(lineOf).filter(Boolean);
}
