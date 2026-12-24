import { hc, setShared, shared } from "herdr";
import { isHeld, isResting } from "./bot-lock.js";
import { hasBox } from "./draft.js";
import { isFree, readBot } from "./team.js";

const timeToLookAgain = 5000;
const looksToMark = 2;
const fewestLines = 10;

const marks = () => shared("bots.hidden") ?? {};

function mark(name, seen) {
  const { [name]: previous, ...others } = marks();
  if (!seen && !previous) return;
  setShared("bots.hidden", seen ? { ...others, [name]: seen } : others);
}

export function boxIn(screen) {
  if (hasBox(screen)) return "shown";
  return screen.trim() && screen.split("\n").length >= fewestLines ? "hidden" : "unread";
}

async function screenOf(address) {
  try {
    const { code, stdout } = await hc(["read", "--json", "--lines", "0", "--", address]);
    return code === 0 ? String(JSON.parse(stdout).text ?? "") : "";
  } catch {
    return "";
  }
}

const rests = (bot) => bot.agent === "claude" && Boolean(bot.address) && (isFree(bot) || Boolean(bot.hidesBox));

const canLook = (bot) => rests(bot) && !isResting(bot.name);

export class HiddenBoxes {
  constructor() {
    this.entries = new Map();
    this.nextTurn = 0;
  }

  follow(bots, cx) {
    const present = new Map(bots.map((bot) => [bot.name, bot]));
    Object.keys(marks()).filter((name) => !present.get(name)?.hidesBox).forEach((name) => mark(name, null));
    [...this.entries].filter(([name, { address }]) => !present.has(name) || !canLook(present.get(name)) || present.get(name).address !== address).forEach(([name]) => this.entries.delete(name));
    bots.filter((bot) => canLook(bot) && !this.entries.has(bot.name)).forEach((bot) => this.entries.set(bot.name, { address: bot.address, looks: 0, lookedAt: 0, nextLook: 0 }));
    const next = this.next();
    if (!next) return;
    const [name, entry] = next;
    entry.isLooking = true;
    cx.spawn(async () => {
      try {
        await this.look(name, entry);
      } finally {
        entry.isLooking = false;
      }
    });
  }

  next() {
    const ready = [...this.entries].filter(([name, entry]) => !entry.isLooking && !isHeld(name));
    const [due] = ready.filter(([, entry]) => Date.now() >= entry.nextLook).sort(([, one], [, other]) => one.nextLook - other.nextLook);
    if (due || Date.now() < this.nextTurn) return due;
    this.nextTurn = Date.now() + timeToLookAgain;
    return ready.filter(([, entry]) => entry.nextLook === Infinity).sort(([, one], [, other]) => one.lookedAt - other.lookedAt)[0];
  }

  async look(name, entry) {
    entry.lookedAt = Date.now();
    entry.nextLook = Date.now() + timeToLookAgain;
    const box = boxIn(await screenOf(entry.address));
    const bot = readBot(name);
    if (!canLook(bot) || bot.address !== entry.address) return;
    if (box === "hidden") entry.looks += 1;
    if (box === "shown") {
      entry.looks = 0;
      mark(name, null);
    }
    if (entry.looks >= looksToMark && !bot.hidesBox) mark(name, { address: entry.address, since: Date.now() });
    if (!entry.looks && !readBot(name).hidesBox) entry.nextLook = Infinity;
  }
}
