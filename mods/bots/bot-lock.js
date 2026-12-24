import { exec, setShared, shared } from "herdr";

const longestWait = 60000;
const pause = 0.2;
const lease = 10000;
const longestHold = 300000;
const timeToRenew = 2;

const held = () => shared("bots.held") ?? {};
const rests = () => shared("bots.rests") ?? {};

export const isHeld = (name) => Date.now() < (held()[name]?.until ?? 0);

export const isResting = (name) => Date.now() < (rests()[name] ?? 0);

const isCurrent = (turn) => held()[turn.name]?.id === turn.id;

function extend(turn) {
  setShared("bots.held", { ...held(), [turn.name]: { id: turn.id, until: Date.now() + lease } });
}

async function renew(turn, longest) {
  const limit = Date.now() + longest;
  while (isCurrent(turn) && Date.now() < limit) {
    await exec("sleep", [String(timeToRenew)]);
    if (isCurrent(turn) && Date.now() < limit) extend(turn);
  }
}

export function hold(name, longest = longestHold) {
  if (isHeld(name)) return null;
  const turn = { name, id: `${Date.now()}-${Math.random()}` };
  extend(turn);
  renew(turn, longest);
  return turn;
}

export function release(turn, rest = 0) {
  if (rest) setShared("bots.rests", { ...rests(), [turn.name]: Date.now() + rest });
  if (!isCurrent(turn)) return;
  const { [turn.name]: _released, ...others } = held();
  setShared("bots.held", others);
}

export function releaseEveryone() {
  setShared("bots.held", {});
  setShared("bots.rests", {});
}

export async function whenFree(name, work) {
  const turn = isResting(name) ? null : hold(name);
  if (!turn) return null;
  try {
    return await work();
  } finally {
    release(turn);
  }
}

export async function whileHeld(name, work) {
  const limit = Date.now() + longestWait;
  let turn = hold(name);
  while (!turn) {
    if (Date.now() >= limit) throw new Error("The bot is restarting or receiving a message. Try again in a moment");
    await exec("sleep", [String(pause)]);
    turn = hold(name);
  }
  try {
    return await work();
  } finally {
    release(turn);
  }
}
