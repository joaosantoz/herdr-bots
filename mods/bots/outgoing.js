import { setShared, shared } from "herdr";
import { isFromBefore, isOverdue, withoutArrived } from "./arrivals.js";
import { isHeld } from "./bot-lock.js";
import { identityOf, isRecognized } from "./known-folders.js";
import { botsRoot } from "./team.js";

let current = { token: null, root: null, queues: {} };

const saved = () => shared("bots.outgoing") ?? {};

function restored(message) {
  if (["sending", "checking"].includes(message.state)) return { ...message, state: "checking", doubtSince: 0 };
  return message.state === "waiting" && !message.folder ? { ...message, state: "failed" } : { ...message };
}

const written = (message) => (message.state === "sending" && !message.sentAt ? { ...message, state: "waiting" } : message);

export function outgoingQueues() {
  const { token = null, queues = {} } = saved()[botsRoot()] ?? {};
  if (current.root === botsRoot() && current.token === token) return current.queues;
  current = { token, root: botsRoot(), queues: Object.fromEntries(Object.entries(queues).map(([name, messages]) => [name, messages.map(restored)])) };
  return current.queues;
}

export function saveOutgoing() {
  const queues = Object.fromEntries(Object.entries(outgoingQueues()).filter(([, messages]) => messages.length).map(([name, messages]) => [name, messages.map(written)]));
  current.token = `${Date.now()}-${Math.random()}`;
  setShared("bots.outgoing", { ...saved(), [botsRoot()]: { token: current.token, queues } });
}

export async function identify(message, folder) {
  const identity = await identityOf(folder);
  const isInLine = Object.values(outgoingQueues()).some((messages) => messages.includes(message));
  if (message.folder || !identity || !isInLine) return;
  message.folder = identity;
  saveOutgoing();
}

export function keepOutgoing(name, belongs) {
  const messages = outgoingQueues()[name] ?? [];
  const kept = messages.filter(belongs);
  if (kept.length === messages.length) return;
  outgoingQueues()[name] = kept;
  saveOutgoing();
}

export async function forgetOldBot({ name, folder }) {
  if (!outgoingQueues()[name]?.length) return;
  const [identity, isKnown] = await Promise.all([identityOf(folder), isRecognized(name)]);
  if (identity && isKnown) keepOutgoing(name, (message) => !message.folder || message.folder === identity);
}

export function adoptMessages(name, identity) {
  const messages = (outgoingQueues()[name] ?? []).filter((message) => message.folder !== identity);
  if (!identity || !messages.length) return;
  messages.forEach((message) => {
    message.folder = identity;
  });
  saveOutgoing();
}

export function forgetMissingQueues(names) {
  Object.keys(outgoingQueues()).filter((name) => !names.includes(name)).forEach((name) => keepOutgoing(name, () => false));
}

export function forgetArrived(name, items) {
  const missing = withoutArrived(`bot:${name}`, outgoingQueues()[name] ?? [], items);
  keepOutgoing(name, (message) => missing.includes(message));
}

const namesWith = (state) => Object.keys(outgoingQueues()).filter((name) => outgoingQueues()[name].some((message) => message.state === state));

export const namesInDoubt = () => namesWith("checking");

export const namesWithSent = () => namesWith("sent");

export function freeAbandoned() {
  const abandoned = namesWith("sending").filter((name) => !isHeld(name)).flatMap((name) => outgoingQueues()[name].filter((message) => message.state === "sending"));
  abandoned.forEach((message) => {
    message.state = message.sentAt ? "checking" : "waiting";
    message.doubtSince = Date.now();
    if (!message.sentAt) message.attempt = null;
  });
  if (abandoned.length) saveOutgoing();
}

export const overdueDoubts = (name) => (outgoingQueues()[name] ?? []).filter((message) => message.state === "checking" && isOverdue(message.doubtSince));

export function endDoubts(name, overdue) {
  const lost = (outgoingQueues()[name] ?? []).filter((message) => message.state === "checking" && overdue.includes(message));
  lost.forEach((message) => {
    message.state = "failed";
  });
  if (lost.length) saveOutgoing();
  return lost;
}

export function forgetOldSent() {
  const isOld = ({ state, sentAt }) => state === "sent" && isFromBefore(sentAt) && isOverdue(sentAt);
  Object.keys(outgoingQueues()).filter((name) => !namesInDoubt().includes(name)).forEach((name) => keepOutgoing(name, (message) => !isOld(message)));
}
