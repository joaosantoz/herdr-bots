import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listed, shown } from "./hc-shapes.mjs";
const { world } = await import("herdr");
const base = "../../mods/bots/";
const { query } = await import(base + "database.js");
const t = await import(base + "tasks.js");
const { allow } = await import(base + "permissions.js");
const { groupedChanges, readHistory, describeChange } = await import(base + "task-history.js");

const programs = fileURLToPath(new URL("./programs", import.meta.url));
export const command = fileURLToPath(new URL("../../mods/bots/command/bots", import.meta.url));
export const bots = ["planner", "writer", "reviewer"];
const elsewhere = 999999;
const pending = [];
export const cx = {
  notify() {},
  spawn(work) {
    const run = work(cx);
    pending.push(run);
    return run;
  },
  timer: { every() {} },
  focus_handle: () => ({ focus() {}, is_focused: () => false }),
  bind_keys: (bindings) => bindings.length,
  propagate() {},
  sleep: (time) => new Promise((done) => setTimeout(done, time)),
  new(View, given) {
    const view = new View(given);
    view.init?.(given, this);
    return view;
  },
  stop_propagation() {},
};
export const settle = async () => {
  while (pending.length) await pending.shift();
};
export const folder = () => `${world.home}/terminals`;
export const environment = () => ({ HOME: world.home, PATH: `${programs}:/usr/bin:/bin`, TERMINALS: folder() });
const root = () => world.root ?? `${world.home}/botz`;
const terminal = (name, pid, more = {}) => ({ ...shown({ address: `t-${name}`, name, cwd: `${root()}/${name}`, state: "live", pid }), ...more });

export function openTerminals(caller, more = {}) {
  const terminals = bots.map((name) => terminal(name, name === caller ? process.pid : elsewhere, name === caller ? more : {}));
  writeFileSync(`${folder()}/ls.json`, JSON.stringify({ terminals: terminals.map(listed) }));
  terminals.forEach((opened) => writeFileSync(`${folder()}/${opened.address}.json`, JSON.stringify(opened)));
}

export function run(args, more = {}, start = [command]) {
  return new Promise((resolve) => {
    execFile(world.shell ?? "/bin/sh", [...start, ...args], { env: { ...environment(), ...more } }, (error, stdout, stderr) =>
      resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
}

export async function as(caller, args, more) {
  openTerminals(caller);
  return run(["board", ...args], more);
}

export const showLayout = (layout) => writeFileSync(`${folder()}/status.json`, layout ? JSON.stringify({ layout, errors: [] }, null, 2) : "");
export const start = async (caller, id, given) => as(caller, ["start", String(id), ...(given ?? (await read(id)))]);

export const version = async (id) => (await query`select coalesce(max(id), 0) as version from task_changes where task = ${String(id)}`)[0].version;
export const total = async () => (await query`select (select count(*) from task_changes) || ' ' || (select count(*) from tasks) || ' ' || (select count(*) from task_checks) as total`)[0].total;
export const read = async (id) => ["--version", String(await version(id))];
export const lines = async (id) => groupedChanges(await readHistory(id)).map(describeChange);
export const card = (more = {}) => t.createTask({ title: "Fix it", details: "the page", bot: "writer", ...more });
export const task = async (id) => (await t.readTasks()).find((candidate) => candidate.id === id);

export async function refused(result, message, before) {
  assert.deepEqual([result.code, result.stdout, result.stderr], [1, "", `${message}\n`]);
  assert.equal(await total(), before);
}

export async function prepare() {
  rmSync(world.home, { recursive: true, force: true });
  mkdirSync(folder(), { recursive: true });
  bots.forEach((bot) => mkdirSync(`${world.home}/botz/${bot}`, { recursive: true }));
  Object.assign(world, {
    root: null,
    shell: null,
    shared: { "bots.agents": Object.fromEntries(bots.map((bot) => [bot, "claude"])) },
    bots: Object.fromEntries(bots.map((bot) => [bot, "idle"])),
    hc: [],
    onHc: null,
    opened: [],
    closed: [],
    notified: [],
    props: { botsRoot: "~/botz", overlay: "o" },
  });
  showLayout("bots");
  await allow("planner", "board");
}

export const cleanUp = () => rmSync(world.home, { recursive: true, force: true });
