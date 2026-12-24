import { appHome, checking, exec, notify } from "herdr";
import { botsRoot } from "./team.js";

const interval = 60000;
const timeToTryAgain = 1800000;
const longestRun = 120000;
const copiesKept = 7;

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

export class DailyCopy {
  init(cx) {
    this.copied = null;
    this.running = false;
    this.warned = false;
    this.nextTry = 0;
    if (checking()) return;
    cx.timer.every(interval, (cx) => cx.spawn(() => this.follow()));
  }

  async follow() {
    const day = today();
    if (this.running || this.copied === day || Date.now() < this.nextTry) return;
    this.running = true;
    this.nextTry = Date.now() + timeToTryAgain;
    try {
      if (await this.copy(day)) Object.assign(this, { copied: day, nextTry: 0 });
      this.warned = false;
    } catch (error) {
      this.warn(error.message);
    } finally {
      this.running = false;
    }
  }

  async copy(day) {
    const folder = `${appHome()}/bots-backups`;
    const { code, stdout, stderr } = await exec("perl", [`${appHome()}/mods/bots/daily-copy.pl`, `${botsRoot()}/bots.db`, folder, day, String(copiesKept)], { timeout: longestRun });
    if (code !== 0) throw new Error(stderr.trim() || "The copy stopped before the end");
    const [state, reason] = stdout.split("\n");
    if (reason) notify({ title: "No older copy of bots.db was deleted", body: `${reason}. The app deletes no copy in ${folder} until you delete the ones that cause this`, level: "warning" });
    return state === "done";
  }

  warn(reason) {
    if (this.warned) return;
    this.warned = true;
    notify({ title: "Couldn't make the daily copy of bots.db", body: `${reason}. The app tries again every 30 minutes`, level: "error" });
  }
}
