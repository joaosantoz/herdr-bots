import { shared } from "herdr";

export const longestCategory = 24;

const invisible = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;
const widthless = /[\u00ad\u200b\u2060\ufeff]/g;
const visible = /[^\p{C}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;

export const inNameOrder = (first, second) => first.localeCompare(second);

export function labelFrom(text, known, kind) {
  const label = text.normalize("NFC").replace(widthless, "").replace(invisible, " ").replace(/\s+/g, " ").trim();
  if (!visible.test(label)) return "";
  if ([...label].length > longestCategory) throw new Error(`use up to ${longestCategory} characters for the ${kind}`);
  return known.find((other) => other.toLowerCase() === label.toLowerCase()) ?? label;
}

export const categoryFrom = (text, known) => labelFrom(text, known, "category");

export function categoriesOfOthers(name) {
  const profiles = shared("bots.profiles") ?? {};
  const others = Object.keys(shared("bots.agents") ?? {}).filter((other) => other !== name);
  return [...new Set(others.map((other) => profiles[other]?.category).filter(Boolean))].sort(inNameOrder);
}
