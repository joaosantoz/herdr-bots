export const world = { shared: { "bots.selected": "editor" }, terminals: [], agents: [], sent: [], transcript: "", hold: null, code: 0 };
export const home = () => "/h",
  appHome = () => "/h/.config/herdr-app",
  props = () => ({ botsRoot: "/h/b" }),
  shared = (k) => world.shared[k],
  setShared = (k, v) => {
    world.shared[k] = v;
  };
export const terminals = () => world.terminals,
  agents = () => world.agents,
  settings = () => ({}),
  theme = () => new Proxy({}, { get: () => "#000" });
export const hc = async (a) => {
  world.sent.push(a);
  if (world.hold) await world.hold;
  return { code: world.code, stdout: '{"text":""}', stderr: "x" };
};
export const exec = async (c, a) => {
  if (c === "sqlite3")
    return {
      code: 0,
      stdout: a.some((part) => part.includes("json_group_array(json_object('id', id")) ? JSON.stringify([{ agent: "claude", switches: "[]" }]) : "[]",
    };
  if (a.includes("attach")) return { stdout: `${"─".repeat(20)}\n❯\n${"─".repeat(20)}` };
  if (c === "ls") return { stdout: "s.jsonl" };
  if (c === "perl" && a.at(-1).endsWith("/s.jsonl")) return { stdout: world.transcript };
  if (c === "perl" && a[1]?.includes("stat $_")) return { code: 0, stdout: "1 1\n".repeat(a.length - 2) };
  return { stdout: "" };
};
export const readTextFile = async () => "",
  notify = () => {},
  setBadge = () => {},
  run = () => {},
  knownAgents = async () => [],
  window = () => ({}),
  layout = () => ({}),
  focused = () => null,
  checking = () => false;
export const watchFolder = () => {
  const p = new Promise(() => {});
  p.cancel = () => {};
  return p;
};
export const exists = async (p) => !p.includes("devin"),
  readdir = async () => ["AGENTS.md", "TEAM.md"];
export const closeOverlay = () => {},
  openOverlay = () => {};
export const writeTextFile = async () => {};

export const layouts = () => ["main"];

export const spaces = () => [];
