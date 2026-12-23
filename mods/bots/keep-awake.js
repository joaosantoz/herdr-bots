import { checking, exec, setShared, shared } from "herdr";
import { readSettings } from "./phone-files.js";
import { isFree, readBot } from "./team.js";

const interval = 5000;
const lease = 60000;
const renewal = 30000;
const lowestBattery = 20;
const ask = 'command -v caffeinate >/dev/null || exit 1; caffeinate -i -t "$1" -w "$PPID" </dev/null >/dev/null 2>&1 &';

function saved() {
  const { until = 0, problem = null } = shared("bots.awake") ?? {};
  const left = until - Date.now();
  return { until: left > 0 && left <= lease ? until : 0, problem };
}

function save(next) {
  if (JSON.stringify(next) !== JSON.stringify(shared("bots.awake"))) setShared("bots.awake", next);
}

export const staysAwake = () => shared("bots.keepAwake") !== false;

export function awakeState() {
  const { until, problem } = saved();
  if (until) return "awake";
  return staysAwake() && problem ? problem : "free";
}

export function isBatteryLow(report) {
  if (!report.includes("'Battery Power'")) return false;
  const level = report.match(/(\d+)%/);
  return Boolean(level) && Number(level[1]) < lowestBattery;
}

async function outputOf(command, args) {
  try {
    const { code, stdout } = await exec(command, args);
    return code === 0 ? stdout : null;
  } catch {
    return null;
  }
}

const canReceiveSoon = (bot) => isFree(bot) || ["working", "starting"].includes(bot.status);

export class KeepAwake {
  init(cx, read) {
    this.read = read;
    this.running = false;
    this.lowAt = 0;
    this.hasAsked = false;
    if (checking()) return;
    cx.timer.every(interval, (cx) => {
      if (this.running) return;
      this.running = true;
      cx.spawn(() => this.follow());
    });
  }

  async follow() {
    try {
      await this.advance();
    } finally {
      this.running = false;
    }
  }

  async hasWork() {
    const { bots, waiting } = this.read();
    if (bots.some((name) => readBot(name).status === "working")) return true;
    if (waiting.some((name) => canReceiveSoon(readBot(name)))) return true;
    return Boolean((await readSettings())?.enabled);
  }

  async advance() {
    const until = this.hasAsked ? saved().until : 0;
    if (until - Date.now() > renewal) return;
    if (!staysAwake() || !(await this.hasWork())) {
      save({ until, problem: null });
      return;
    }
    if (Math.abs(Date.now() - this.lowAt) < renewal) return;
    await this.hold(until);
  }

  async hold(until) {
    if (isBatteryLow((await outputOf("pmset", ["-g", "batt"])) ?? "")) {
      this.lowAt = Date.now();
      save({ until, problem: "low" });
      return;
    }
    const startedAt = Date.now();
    const isHeld = (await outputOf("sh", ["-c", ask, "sh", String(lease / 1000)])) !== null;
    this.hasAsked ||= isHeld;
    save(isHeld ? { until: startedAt + lease, problem: null } : { until, problem: "failed" });
  }
}
