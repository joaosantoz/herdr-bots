import { shared } from "herdr";
import { query } from "./database.js";

export const longestCategory = 24;

const invisible = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;
const widthless = /[\u00ad\u200b\u2060\ufeff]/g;
const visible = /[^\p{C}\p{Z}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;

export const inNameOrder = (first, second) => first.localeCompare(second);

export function categoryFrom(text, known) {
  const category = text.normalize("NFC").replace(widthless, "").replace(invisible, " ").replace(/\s+/g, " ").trim();
  if (!visible.test(category)) return "";
  if ([...category].length > longestCategory) throw new Error(`use up to ${longestCategory} characters for the category`);
  return known.find((other) => other.toLowerCase() === category.toLowerCase()) ?? category;
}

export function categoriesOfOthers(name) {
  const profiles = shared("bots.profiles") ?? {};
  const others = Object.keys(shared("bots.agents") ?? {}).filter((other) => other !== name);
  return [...new Set(others.map((other) => profiles[other]?.category).filter(Boolean))].sort(inNameOrder);
}

export const forgetCategory = (name) => query`delete from bot_categories where bot = ${name}`;
