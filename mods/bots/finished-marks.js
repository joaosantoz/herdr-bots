import { setShared, shared } from "herdr";

const key = "bots.finished";
const marks = () => shared(key);
const timeOf = (time) => Date.parse(time);

export function unseenOf(finished) {
  const kept = marks();
  if (!kept) return [];
  const isNew = ({ since, isMoved }) => since >= timeOf(kept.from) && (!isMoved || since >= timeOf(kept.movedFrom));
  const isUnseen = ({ task, since, isMoved }) => isNew({ since, isMoved }) && !(since <= timeOf(kept.seen[task.id]));
  return finished.filter(isUnseen).sort((first, second) => second.since - first.since || second.task.id - first.task.id);
}

export function markSeen(id) {
  const kept = marks();
  if (kept && id !== null) setShared(key, { ...kept, seen: { ...kept.seen, [id]: new Date().toISOString() } });
}

export function clearFinished(listed) {
  const kept = marks();
  const newest = Math.max(timeOf(kept.from), ...listed.map(({ since }) => since));
  const from = new Date(newest).toISOString();
  const later = Object.entries(kept.seen).filter(([, time]) => timeOf(time) >= newest);
  const tied = listed.filter(({ since }) => since === newest).map(({ task }) => [task.id, from]);
  setShared(key, { ...kept, from, seen: Object.fromEntries([...later, ...tied]) });
}

export function keepMarks(finished) {
  const kept = marks();
  const now = new Date().toISOString();
  if (!kept) return setShared(key, { from: now, movedFrom: now, seen: {} });
  if (!kept.movedFrom) return setShared(key, { ...kept, movedFrom: now });
  const ids = new Set(finished.map(({ task }) => String(task.id)));
  const seen = Object.entries(kept.seen).filter(([id]) => ids.has(id));
  if (seen.length < Object.keys(kept.seen).length) setShared(key, { ...kept, seen: Object.fromEntries(seen) });
}
