import { exec, setShared, shared } from "herdr";
import { readDraft } from "./draft.js";
import { isRecognized } from "./known-folders.js";

const mostLooks = 3;
const timeToLookAgain = 5000;
const timeToRefresh = 3000;
const pause = 0.3;

const texts = () => shared("bots.texts") ?? {};

const nextLook = (name) => texts()[name]?.nextLook ?? 0;

export const isHeldByText = (name) => Date.now() < nextLook(name);

export const hasUnsentText = (name) => Date.now() < nextLook(name) + timeToRefresh;

function show({ name, address }, hasText) {
  const { [name]: shown, ...others } = texts();
  if (!hasText && !shown) return;
  setShared("bots.texts", hasText ? { ...others, [name]: { address, nextLook: Date.now() + timeToLookAgain } } : others);
}

const hasSeenText = (bot) => texts()[bot.name]?.address === bot.address;

const isRead = (draft) => ["text", "none"].includes(draft);

export async function hasDraft(bot) {
  const draft = await readDraft(bot);
  if (draft === "unclear" && !hasSeenText(bot)) return false;
  if (!isRead(draft)) return null;
  show(bot, draft === "text");
  return draft === "text";
}

async function lookAt(bot, looks = 1) {
  const draft = await readDraft(bot);
  if (isRead(draft)) return draft === "text";
  if (hasSeenText(bot)) return true;
  if (looks >= mostLooks) return false;
  await exec("sleep", [String(pause)]);
  return lookAt(bot, looks + 1);
}

export async function canSendTo(bot) {
  if (isHeldByText(bot.name) || !(await isRecognized(bot.name))) return false;
  const hasText = await lookAt(bot);
  show(bot, hasText);
  return !hasText;
}
