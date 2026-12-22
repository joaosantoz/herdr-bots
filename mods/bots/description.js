export const descriptionRequest = "Describe your job in two sentences, for the profile I see when I open this conversation. Use only what you already know, and answer with nothing but the two sentences. If you have no defined job yet, just say so.";

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

export function descriptionTurn(items) {
  const start = items.findLastIndex((item) => item.kind === "mine" && singleSpaced(item.text) === descriptionRequest);
  if (start < 0) return { current: false, answer: null };
  const following = items.slice(start + 1);
  const end = following.findIndex((item) => item.kind === "mine");
  const turn = end < 0 ? following : following.slice(0, end);
  return { current: end < 0, answer: turn.findLast((item) => item.kind === "reply")?.text.trim() ?? null };
}
