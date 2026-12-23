import { setShared, shared } from "herdr";
import { hasUnsentText } from "./unsent-text.js";

const reasons = {
  draft: (name) => `Waiting: text not sent in the terminal of ${name}`,
  background: (name) => `Waiting: ${name} has work in the background`,
};

const waits = () => shared("bots.waits") ?? {};

export function showWait(name, wait) {
  const { [name]: shown = null, ...others } = waits();
  if (shown === wait) return;
  setShared("bots.waits", wait ? { ...others, [name]: wait } : others);
}

export const forgetWaits = () => setShared("bots.waits", {});

export const waitsForText = (name) => waits()[name] === "draft" || hasUnsentText(name);

export const roomWaitOf = (name) => (waitsForText(name) ? "Waiting: text not sent in its terminal" : null);

export const waitOf = (name) => reasons[waitsForText(name) ? "draft" : waits()[name]]?.(name) ?? null;
