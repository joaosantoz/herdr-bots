import { beginningOf, cleaned } from "./requests.js";

export const longestDescription = 400;
const longestRole = 80;

export const descriptionRequest = "Describe your job in two sentences, so that other bots know when to call you. Use only what you already know, and answer with nothing but the two sentences. If you have no defined job yet, just say so.";

const introductionSection = /^#+ +how other bots see it *\n(.*?)(?=^#+ |(?![^]))/ims;

export const introductionFrom = (instructions) => cleaned(instructions).match(introductionSection)?.[1].trim() || null;

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

const shortened = (text, limit) => (text.length > limit ? `${beginningOf(text, limit)}…` : text);

export function describedBot({ name, role, description }) {
  const label = shortened(singleSpaced(cleaned(role ?? "")), longestRole);
  const text = shortened(cleaned(description ?? ""), longestDescription);
  return [`- ${name}${label && `, ${label}`}`, text && text.replace(/^/gm, "  ")].filter(Boolean).join("\n");
}

export function descriptionTurn(items) {
  const start = items.findLastIndex((item) => item.kind === "mine" && singleSpaced(item.text) === descriptionRequest);
  if (start < 0) return { current: false, answer: null };
  const following = items.slice(start + 1);
  const end = following.findIndex((item) => item.kind === "mine");
  const turn = end < 0 ? following : following.slice(0, end);
  return { current: end < 0, answer: turn.findLast((item) => item.kind === "reply")?.text.trim() ?? null };
}
