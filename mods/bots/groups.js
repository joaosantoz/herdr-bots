import { inNameOrder } from "./categories.js";
import { compareConversations, conversationKey } from "./conversations.js";

const top = { id: "top", title: null };
const rooms = { id: "rooms", title: "Rooms" };
const arrived = { id: "arrived", title: null };
const others = { id: "others", title: "No category" };

export const groupOf = (category) => `category-${category}`;

const isBlocked = ({ status }) => status === "blocked";

const isOnTop = (conversation) => isBlocked(conversation) || Boolean(conversation.pinned);

const isGrouped = (conversations) => conversations.some(({ category }) => category);

const placeOf = (conversation) => [conversationKey(conversation), Boolean(conversation.pinned), conversation.category ?? null];

function groupsFor(conversations) {
  if (!isGrouped(conversations)) return [{ ...top, holds: () => true }];
  const categories = [...new Set(conversations.map(({ category }) => category).filter(Boolean))].sort(inNameOrder);
  return [
    { ...top, holds: isOnTop },
    { ...rooms, holds: ({ room }) => Boolean(room) },
    ...categories.map((title) => ({ id: groupOf(title), title, holds: ({ category }) => category === title })),
    { ...others, holds: () => true },
  ];
}

export function groupsOf(conversations) {
  const sorted = conversations.toSorted(compareConversations);
  const groups = groupsFor(sorted);
  const placed = sorted.map((conversation) => ({ key: conversationKey(conversation), id: groups.find(({ holds }) => holds(conversation)).id }));
  return groups
    .map(({ id, title }) => ({ id, title, keys: placed.filter((place) => place.id === id).map(({ key }) => key) }))
    .filter(({ keys }) => keys.length);
}

const placesOf = (conversations) => new Map(conversations.map((conversation) => [conversationKey(conversation), JSON.stringify(placeOf(conversation))]));

export class Groups {
  constructor() {
    this.groups = [];
    this.grouped = false;
    this.order = "";
    this.places = new Map();
  }

  isHeld(places, pointed) {
    if (!pointed || !this.grouped) return false;
    return [...places].every(([key, place]) => !this.places.has(key) || this.places.get(key) === place);
  }

  receive(places) {
    const added = [...places.keys()].filter((key) => !this.places.has(key));
    if (!added.length) return;
    this.groups = [...this.groups, { ...arrived, keys: added }];
    this.places = new Map([...this.places, ...places]);
    this.order = "";
  }

  follow(conversations, pointed) {
    const order = JSON.stringify(conversations.map((conversation) => [...placeOf(conversation), isBlocked(conversation), conversation.last?.time]));
    if (order === this.order) return this.groups;
    const places = placesOf(conversations);
    if (this.isHeld(places, pointed)) {
      this.receive(places);
      return this.groups;
    }
    this.groups = groupsOf(conversations);
    this.grouped = isGrouped(conversations);
    this.order = order;
    this.places = places;
    return this.groups;
  }
}
