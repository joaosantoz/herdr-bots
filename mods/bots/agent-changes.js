import { checking, exec, notify, setShared, shared } from "herdr";
import { changeBot } from "./handoff.js";
import { shownName } from "./names.js";
import { readBot } from "./team.js";

const pause = 0.1;
const timeToShow = 1;

const changes = () => shared("bots.changes") ?? {};

const isCurrent = (name, id) => changes()[name]?.id === id;

const isOpen = (change) => ["waiting", "changing"].includes(change?.state);

const keep = (name, change) => setShared("bots.changes", { ...changes(), [name]: change });

function forget(name) {
  const { [name]: _ended, ...others } = changes();
  setShared("bots.changes", others);
}

export async function requestChange({ name }, agent, choice, anyway = false) {
  if (isOpen(changes()[name])) throw new Error(`${shownName(name)} is already changing. Try again in a moment`);
  const id = `${Date.now()}-${Math.random()}`;
  keep(name, { id, agent, choice, anyway, state: "waiting" });
  while (isCurrent(name, id) && isOpen(changes()[name])) await exec("sleep", [String(pause)]);
  if (!isCurrent(name, id)) return;
  const { problem } = changes()[name];
  forget(name);
  throw new Error(problem);
}

async function apply(name, change) {
  try {
    await changeBot(readBot(name), change.agent, change.choice, change.anyway);
    forget(name);
  } catch (error) {
    keep(name, { ...change, state: "failed", problem: error.message });
    await exec("sleep", [String(timeToShow)]);
    if (!isCurrent(name, change.id)) return;
    forget(name);
    notify({ title: `Couldn't change ${shownName(name)}`, body: error.message, level: "error" });
  }
}

export class AgentChanges {
  init() {
    if (!checking()) setShared("bots.changes", {});
  }

  follow(cx) {
    Object.entries(changes()).filter(([, change]) => change.state === "waiting").forEach(([name, change]) => {
      keep(name, { ...change, state: "changing" });
      cx.spawn(() => apply(name, change));
    });
  }
}
