import { shownName } from "./names.js";
import { cleaned } from "./requests.js";
import { listedFields } from "./task-history.js";
import { fullTime } from "./team.js";

const approvedTexts = ["title", "details", "done_when"];

export function approvalOf(history) {
  const index = history.findLastIndex(({ field }) => field === "approval");
  const given = history[index];
  if (!given || given.value === "none") return null;
  const isOfUser = given.value === "user";
  const changes = history.slice(index + 1).filter(({ field, author_kind }) => approvedTexts.includes(field) && !(isOfUser && author_kind === "user"));
  return { ...given, isOfUser, changes };
}

function changesAfter(changes) {
  const names = [...new Set(changes.map(({ author }) => author))];
  return names.map((author) => `${author ? shownName(author) : "You"} changed the ${listedFields(changes.filter((change) => change.author === author))}`);
}

export function describeApproval({ isOfUser, author, time, note, changes }) {
  const recorder = isOfUser && author ? `, recorded by ${shownName(author)}` : "";
  const given = `Approved by ${isOfUser ? "you" : shownName(author)} on ${fullTime(time)}${recorder}${note ? `: ${cleaned(note)}` : ""}`;
  return { given, later: changes.length ? `After the approval, ${changesAfter(changes).join(", and ")}` : null };
}
