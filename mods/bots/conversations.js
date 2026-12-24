import { shownName } from "./names.js";

const timeOf = (message) => Date.parse(message?.time) || 0;

const movedTime = ({ last }) => timeOf(last && "moved" in last ? { time: last.moved } : last);

const readTime = ({ last }) => timeOf(last && "chatTime" in last ? { time: last.chatTime } : last);

const originOf = ({ room, task, to }) => (room && `room ${room}`) || (task && `task ${task}`) || `to ${shownName(to)}`;

export function lastOfBot(chat, write) {
  if (!chat && !write) return chat;
  const answered = chat?.answeredAt ?? (chat?.kind === "reply" ? chat.time : undefined);
  const isNewer = Boolean(write) && timeOf(write) >= timeOf(chat);
  const shown = isNewer ? { time: write.time, text: `${originOf(write)}: ${write.text}`, written: true } : chat;
  const moved = write && timeOf(write) > timeOf({ time: answered }) ? write.time : answered;
  return { ...shown, received: chat?.kind === "reply", chatTime: chat?.time, moved };
}

export const compactionEvent = (id, time) => ({ kind: "event", id, time, title: "Summarized the earlier conversation", changes: null, failed: false, detail: "", aside: true });

export const titleOf = ({ name, room }) => (room ? name : shownName(name));

export const conversationKey = ({ name, room }) => (room ? `#${name}` : name);

export const needsUser = ({ status, called }) => status === "blocked" || status === "unknown" || Boolean(called);

export function compareConversations(first, second) {
  const blocked = (conversation) => Number(needsUser(conversation));
  const pinned = (conversation) => Number(Boolean(conversation.pinned));
  return blocked(second) - blocked(first)
    || pinned(second) - pinned(first)
    || movedTime(second) - movedTime(first)
    || titleOf(first).localeCompare(titleOf(second));
}

export const isUnread = (conversation, read) => Boolean(conversation.last?.received) && readTime(conversation) > read[conversationKey(conversation)];

export function updatedRead(read, conversations, openKey) {
  const changed = conversations.filter((conversation) => {
    const key = conversationKey(conversation);
    return read[key] === undefined || (key === openKey && readTime(conversation) > read[key]);
  });
  if (!changed.length) return read;
  return { ...read, ...Object.fromEntries(changed.map((conversation) => [conversationKey(conversation), readTime(conversation)])) };
}

export const togglePinned = (pinned, key) => (pinned.includes(key) ? pinned.filter((candidate) => candidate !== key) : [...pinned, key]);

export function movedKey(read, pinned, from, to) {
  const { [from]: time, ...others } = read;
  return {
    read: to && time !== undefined ? { ...others, [to]: time } : others,
    pinned: to ? pinned.map((key) => (key === from ? to : key)) : pinned.filter((key) => key !== from),
  };
}
