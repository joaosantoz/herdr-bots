import { exec, setShared, shared } from "herdr";
import { hasDraft } from "./draft.js";

const mostLooks = 3;
const timeToLookAgain = 5000;
const timeToRefresh = 3000;
const pause = 0.3;

const texts = () => shared("bots.texts") ?? {};

const nextLook = (name) => texts()[name] ?? 0;

export const isHeldByText = (name) => Date.now() < nextLook(name);

export const hasUnsentText = (name) => Date.now() < nextLook(name) + timeToRefresh;

function show(name, hasText) {
  const { [name]: shown, ...others } = texts();
  if (!hasText && !shown) return;
  setShared("bots.texts", hasText ? { ...others, [name]: Date.now() + timeToLookAgain } : others);
}

async function lookAt(bot, looks = 1) {
  const hasText = await hasDraft(bot);
  if (hasText !== null || looks >= mostLooks) return Boolean(hasText);
  await exec("sleep", [String(pause)]);
  return lookAt(bot, looks + 1);
}

export async function canSendTo(bot) {
  if (isHeldByText(bot.name)) return false;
  const hasText = await lookAt(bot);
  show(bot.name, hasText);
  return !hasText;
}
