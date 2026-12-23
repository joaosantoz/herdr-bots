import { exec, setShared, shared } from "herdr";

const longestWait = 60000;
const pause = 0.2;
const lease = 10000;
const longestHold = 300000;
const timeToRenew = 2;

const held = () => shared("bots.held") ?? {};
const rests = () => shared("bots.rests") ?? {};

export const isHeld = (name) => Date.now() < (held()[name] ?? 0);

export const isResting = (name) => Date.now() < (rests()[name] ?? 0);

const isCurrent = (turn) => held()[turn.name] === turn.until;

function extend(turn) {
  turn.until = Date.now() + lease;
  setShared("bots.held", { ...held(), [turn.name]: turn.until });
}

async function renew(turn) {
  const limit = Date.now() + longestHold;
  while (isCurrent(turn) && Date.now() < limit) {
    await exec("sleep", [String(timeToRenew)]);
    if (isCurrent(turn) && Date.now() < limit) extend(turn);
  }
}

export function hold(name) {
  if (isHeld(name)) return null;
  const turn = { name, until: 0 };
  extend(turn);
  renew(turn);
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

export async function whileHeld(name, work) {
  const limit = Date.now() + longestWait;
  let turn = hold(name);
  while (!turn) {
    if (Date.now() >= limit) throw new Error(`${name} is restarting or receiving a message. Try again in a moment`);
    await exec("sleep", [String(pause)]);
    turn = hold(name);
  }
  try {
    return await work();
  } finally {
    release(turn);
  }
}
