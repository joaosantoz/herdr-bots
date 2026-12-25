import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerQuery, needsProgram } from "./database.mjs";
import { inApp, screenText } from "./hc-shapes.mjs";
const temporaryHome = mkdtempSync(join(realpathSync(tmpdir()), "herdr-bots-"));
export const world = {
  get home() {
    return temporaryHome;
  },
  shared: {},
  bots: {},
  hc: [],
  onHc: null,
  props: { botsRoot: "~/botz" },
  notified: [],
  closed: [],
  opened: [],
  beforeExec: null,
  afterExec: null,
  running: 0,
  usesProgram: false,
};
process.on("exit", () => rmSync(temporaryHome, { recursive: true, force: true }));
export const home = () => world.home;
export const appHome = () => `${world.home}/.config/herdr-app`;
const asked = (question) => world.asked?.push(question);
export const shared = (key) => {
  asked(key);
  return world.shared[key];
};
export const setShared = (key, value) => {
  world.shared[key] = structuredClone(value);
};
export const props = () => world.props;
export const checking = () => false;
const addressOf = (name) => world.addresses?.[name] ?? `t-${name}`;
export const terminals = () => {
  asked("terminals");
  return Object.entries(world.bots)
    .filter(([, status]) => status !== "offline")
    .map(([name, status]) => inApp({ status, name, cwd: `${home()}/botz/${name}`, address: addressOf(name), pid: world.pids?.[name] ?? null, message: world.reports?.[name] ?? null }));
};
export const agents = () => {
  asked("agents");
  return Object.entries(world.bots).map(([name, status]) => ({ address: addressOf(name), status: status === "error" ? "blocked" : status, app: world.apps?.[name] ?? null, since: world.since?.[name] ?? null }));
};
export const setBadge = (text) => world.badges?.push(text);
export const window = () => world.window ?? { visible: true };
export const notify = (message) => world.notified.push(message);
export const theme = () => {
  asked("theme");
  return new Proxy({}, { get: (_target, key) => String(key) });
};
export const settings = () => world.settings ?? {};
export const run = (name, args) => {
  world.ran?.push([name, args]);
  return null;
};
export const spaces = () => world.spaces ?? [];
export const focused = () => world.focused ?? null;
export const layout = () => world.layout ?? {};
export const knownAgents = async () => world.knownAgents ?? [];
export const openOverlay = (spec) => world.opened.push(spec);
export const closeOverlay = (id) => world.closed.push(id);
export const writeTextFile = async (path, text, expected) => world.writeTextFile?.(path, text, expected) ?? null;
export const readTextFile = async (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
export const watchFolder = () => world.watchFolder?.() ?? new Promise(() => {});
export async function hc(args) {
  world.hc.push(args);
  await world.onHc?.(args);
  const answer = world.answerHc?.(args);
  if (answer) return { code: 0, stdout: "{}", stderr: "", ...answer };
  if (world.failedHc === args[0]) return { code: 1, stdout: "", stderr: "failed" };
  if (args[0] === "read" && world.screen) return { code: 0, stdout: JSON.stringify(screenText(world.screen())), stderr: "" };
  const pid = args[0] === "get" && world.pids?.[args.at(-1)?.replace(/^t-/, "")];
  return { code: 0, stdout: pid ? JSON.stringify({ foreground: { pid } }) : "{}", stderr: "" };
}
const edge = "─".repeat(60);

const withDisks = ([flag, script, ...others]) => [flag, `BEGIN { *CORE::GLOBAL::stat = sub (;$) { my @found = CORE::stat($_[0]); $found[0] = ${world.diskOf} if @found; @found } } ${script}`, ...others];

export async function whileRunning(work) {
  world.running += 1;
  try {
    return await work();
  } finally {
    world.running -= 1;
  }
}

export const exec = (...given) => whileRunning(() => execute(...given));

const claudeHelp = "  --effort <level>  Effort (low, high)\n  --model <model>  Model ('opus' or 'sonnet')\n  --version\n";

async function execute(command, args, options = {}) {
  world.programs?.push([command, ...args]);
  if (command === "osascript") return world.osascript(args);
  if (command === "devin" && args[0] === "version") return { code: 0, stdout: "devin 3000.10.21\n", stderr: "" };
  if (command === "claude") return { code: 0, stdout: claudeHelp, stderr: "" };
  if (command === "sleep" && world.sleep) return world.sleep(args);
  if (args.includes("attach")) return { code: 0, stdout: world.paint ? "" : `${edge}\n❯\n${edge}`, stderr: "", ...(await world.paint?.(args.at(-1))) };
  const sql = args.slice(args.findIndex((arg) => arg.endsWith(".db")) + 1).join(";\n");
  if (command === "sqlite3") await world.beforeExec?.(sql);
  const isInside = command === "sqlite3" && !world.usesProgram && !needsProgram(args);
  const result = isInside ? await answerQuery(args) : await runProgram(command, args, options);
  if (command === "sqlite3") await world.afterExec?.(sql);
  if (command === "sh") await world.afterShell?.(args);
  if (world.cutOutput?.(command, args)) result.stdout = command === "find" ? result.stdout.split("\n")[0].padEnd(8 * 1024 * 1024, "x") : result.stdout.slice(0, -5);
  world.outputs?.push(result.stdout);
  world.errors?.push(result.stderr);
  return result;
}

const runProgram = (command, args, options) =>
  new Promise((resolve, reject) =>
    execFile(command, command === "perl" && world.diskOf ? withDisks(args) : args, { ...options, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve({ code: 0, stdout, stderr });
      if (typeof error?.code === "string") reject(error);
      resolve({ code: error?.killed ? 124 : (error?.code ?? 0), stdout, stderr });
    }),
  );

export const layouts = () => ["main"];
