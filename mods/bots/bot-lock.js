import { exec, setShared, shared } from "herdr";

const longestWait = 60000;
const pause = 0.2;

const held = () => shared("bots.held") ?? {};
const rests = () => shared("bots.rests") ?? {};

export const isHeld = (name) => Boolean(held()[name]);

export const isResting = (name) => Date.now() < (rests()[name] ?? 0);

export function hold(name) {
  if (isHeld(name)) return false;
  setShared("bots.held", { ...held(), [name]: true });
  return true;
}

export function release(name, rest = 0) {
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
    if (Date.now() >= limit) throw new Error(`${name} is being restarted. Try again in a moment`);
    await exec("sleep", [String(pause)]);
  }
  try {
    return await work();
  } finally {
    release(name);
  }
}
