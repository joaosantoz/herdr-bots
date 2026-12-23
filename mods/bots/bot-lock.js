import { exec, setShared, shared } from "herdr";

const longestWait = 60000;
const pause = 0.2;
const lease = 10000;
const longestHold = 300000;
const timeToRenew = 2;
const mine = new Map();

const held = () => shared("bots.held") ?? {};
const rests = () => shared("bots.rests") ?? {};
const extend = (name) => setShared("bots.held", { ...held(), [name]: Date.now() + lease });

export const isHeld = (name) => Date.now() < (held()[name] ?? 0);

export const isResting = (name) => Date.now() < (rests()[name] ?? 0);

async function renew(name, turn) {
  const limit = Date.now() + longestHold;
  while (mine.get(name) === turn && Date.now() < limit) {
    await exec("sleep", [String(timeToRenew)]);
    if (mine.get(name) === turn && Date.now() < limit) extend(name);
  }
}

export function hold(name) {
  if (isHeld(name)) return false;
  const turn = {};
  mine.set(name, turn);
  extend(name);
  renew(name, turn);
  return true;
}

export function release(name, rest = 0) {
  mine.delete(name);
  const { [name]: _released, ...others } = held();
  if (rest) setShared("bots.rests", { ...rests(), [name]: Date.now() + rest });
  setShared("bots.held", others);
}

export function releaseEveryone() {
  setShared("bots.held", {});
  setShared("bots.rests", {});
}

export async function whileHeld(name, work) {
  const limit = Date.now() + longestWait;
  while (!hold(name)) {
    if (Date.now() >= limit) throw new Error(`${name} is restarting or receiving a message. Try again in a moment`);
    await exec("sleep", [String(pause)]);
  }
  try {
    return await work();
  } finally {
    release(name);
  }
}
