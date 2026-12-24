import { setShared, shared } from "herdr";

const unfinished = ["sending", "sent", "stopping"];
const placeOf = ({ kind, room, task }) => (kind === "room" ? { room } : { card: task });

export function publishPlaces(open) {
  try {
    const answering = open
      .filter(({ kind, state }) => (kind === "room" || kind === "task") && unfinished.includes(state))
      .toSorted((first, second) => String(first.sent_at).localeCompare(String(second.sent_at)));
    const latest = new Map(answering.map((delivery) => [delivery.bot, placeOf(delivery)]));
    const places = Object.fromEntries([...latest].toSorted(([first], [second]) => first.localeCompare(second)));
    if (JSON.stringify(places) !== JSON.stringify(shared("bots.places") ?? {})) setShared("bots.places", places);
  } catch (error) {
    console.error(`Couldn't say where the bots work: ${error.message}`);
  }
}

export function worksIn(bot, place) {
  if (bot.status !== "working") return false;
  const at = shared("bots.places")?.[bot.name];
  if (place.room !== undefined) return at?.room === place.room;
  if (place.card !== undefined) return at?.card === place.card;
  return !at?.room;
}
