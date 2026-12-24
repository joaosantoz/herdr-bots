import { hc, setShared, shared } from "herdr";
import { isHeld, isResting } from "./bot-lock.js";
import { hasBox } from "./draft.js";
import { isFree, readBot } from "./team.js";

const timeToLookAgain = 5000;
const timeBetweenLooks = 1000;
const looksToMark = 2;
const fewestLines = 10;

const marks = () => shared("bots.hidden") ?? {};
const boxes = () => shared("bots.boxes") ?? {};

function keepBox({ name, address }) {
  if (boxes()[name] !== address) setShared("bots.boxes", { ...boxes(), [name]: address });
}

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
    this.nextLook = 0;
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
    if (Date.now() < this.nextLook) return null;
    const ready = [...this.entries].filter(([name, entry]) => !entry.isLooking && !isHeld(name));
    const [turn] = Date.now() < this.nextTurn ? [] : ready.filter(([, entry]) => entry.nextLook === Infinity).sort(([, one], [, other]) => one.lookedAt - other.lookedAt);
    const [due] = ready.filter(([, entry]) => Date.now() >= entry.nextLook).sort(([, one], [, other]) => one.nextLook - other.nextLook);
    if (turn) this.nextTurn = Date.now() + timeToLookAgain;
    if (turn || due) this.nextLook = Date.now() + timeBetweenLooks;
    return turn ?? due;
  }

  async look(name, entry) {
    entry.lookedAt = Date.now();
    entry.nextLook = Date.now() + timeToLookAgain;
    const box = boxIn(await screenOf(entry.address));
    const bot = readBot(name);
    if (!canLook(bot) || bot.address !== entry.address) return;
    entry.looks = box === "hidden" ? entry.looks + 1 : 0;
    if (box === "shown") {
      keepBox(bot);
      mark(name, null);
    }
    if (entry.looks >= looksToMark && !bot.hidesBox && boxes()[name] === bot.address) mark(name, { address: entry.address, since: Date.now() });
    if (!entry.looks && !readBot(name).hidesBox) entry.nextLook = Infinity;
  }
}
