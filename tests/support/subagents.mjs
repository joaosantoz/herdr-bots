export const items = { now: {}, last: {}, fails: false };
export const subagentsOf = (bot) => items.now[bot] ?? [];
export const readSubagents = async (task) => {
  if (items.fails) throw new Error("no access");
  return items.last[task] ?? [];
};
export const followSubagents = async () => {};
export const readRunSubagents = async () => [];
export const hasOpenSubagents = () => false;
export const isOpenAt = () => false;
export const holdRun = () => {};
export const runningCommandsOf = () => 0;
export const runsInBackground = async () => false;
