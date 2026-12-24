import { shownName } from "./names.js";

const timeOf = (message) => Date.parse(message?.time) || 0;

export const compactionEvent = (id, time) => ({ kind: "event", id, time, title: "Summarized the earlier conversation", changes: null, failed: false, detail: "", aside: true });

export const titleOf = ({ name, room }) => (room ? name : shownName(name));

export const conversationKey = ({ name, room }) => (room ? `#${name}` : name);

export const needsUser = ({ status, called }) => status === "blocked" || status === "unknown" || Boolean(called);

export function compareConversations(first, second) {
  const blocked = (conversation) => Number(needsUser(conversation));
  const pinned = (conversation) => Number(Boolean(conversation.pinned));
  return blocked(second) - blocked(first)
    || pinned(second) - pinned(first)
    || timeOf(second.last) - timeOf(first.last)
    || titleOf(first).localeCompare(titleOf(second));
}

export const isUnread = (conversation, read) => Boolean(conversation.last?.received) && timeOf(conversation.last) > read[conversationKey(conversation)];

export function updatedRead(read, conversations, openKey) {
  const changed = conversations.filter((conversation) => {
    const key = conversationKey(conversation);
    return read[key] === undefined || (key === openKey && timeOf(conversation.last) > read[key]);
  });
  if (!changed.length) return read;
  return { ...read, ...Object.fromEntries(changed.map((conversation) => [conversationKey(conversation), timeOf(conversation.last)])) };
}

export const togglePinned = (pinned, key) => (pinned.includes(key) ? pinned.filter((candidate) => candidate !== key) : [...pinned, key]);

export function movedKey(read, pinned, from, to) {
  const { [from]: time, ...others } = read;
  return {
    read: to && time !== undefined ? { ...others, [to]: time } : others,
    pinned: to ? pinned.map((key) => (key === from ? to : key)) : pinned.filter((key) => key !== from),
  };
}
