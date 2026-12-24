import { hc, setShared, shared } from "herdr";
import { canReadBox } from "./draft.js";

const mostKept = 10;

const kept = () => shared("bots.sentTexts") ?? {};

export const sentTo = ({ name, address }) => (kept()[name]?.address === address ? kept()[name].texts : []);

export function forgetSent(name) {
  const { [name]: _seen, ...others } = kept();
  setShared("bots.sentTexts", others);
}

export function sendText(bot, text) {
  if (!canReadBox(bot)) {
    const texts = [...sentTo(bot), { time: Date.now(), isCommand: text.startsWith("/") }].slice(-mostKept);
    setShared("bots.sentTexts", { ...kept(), [bot.name]: { address: bot.address, texts } });
  }
  return hc(["send", "--json", "--", bot.address, text]);
}
