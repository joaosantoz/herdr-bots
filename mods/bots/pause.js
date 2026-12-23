import { notify, setShared, shared } from "herdr";
import { query } from "./database.js";
import { announce as announceRooms } from "./rooms.js";
import { announce as announceTasks } from "./tasks.js";

export const isPaused = () => Boolean(shared("bots.paused"));

function show(paused) {
  setShared("bots.paused", paused);
  announceRooms();
  announceTasks();
}

export async function loadPause() {
  const paused = (await query`select 1 from delivery_pauses`).length > 0;
  if (paused !== isPaused()) show(paused);
}

export async function pauseAll() {
  await query`insert or ignore into delivery_pauses (id) values (1)`;
  show(true);
}

export async function continueAll() {
  await query`delete from delivery_pauses`;
  show(false);
}

export async function togglePause() {
  const paused = isPaused();
  try {
    await (paused ? continueAll() : pauseAll());
  } catch (error) {
    notify({ title: paused ? "Couldn't continue" : "Couldn't pause", body: error.message, level: "error" });
  }
}
