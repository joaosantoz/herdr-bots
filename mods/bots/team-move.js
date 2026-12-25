import { notify, setShared, shared } from "herdr";
import { query } from "./database.js";
import { announce } from "./tasks.js";

export const hasMoved = () => Boolean(shared("bots.teamMoved"));

function show(moved) {
  setShared("bots.teamMoved", moved);
  announce();
}

export async function loadMove() {
  const moved = (await query`select 1 from team_moves`).length > 0;
  if (moved !== hasMoved()) show(moved);
}

export async function setMoved(moved) {
  try {
    await (moved ? query`insert or ignore into team_moves (id) values (1)` : query`delete from team_moves`);
    show(moved);
  } catch (error) {
    notify({ title: "Couldn't change the bots command", body: error.message, level: "error" });
  }
}
