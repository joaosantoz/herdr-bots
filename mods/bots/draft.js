import { exec } from "herdr";

const watch = 'open(STDIN, "<", "/dev/null"); alarm 1; exec(@ARGV) or exit 127';
const notFound = 127;
const suggestion = /(?:\x1b\[7m[^\x1b]\x1b\[0m)?\x1b\[2(?:;[\d;]*)?m[^\x1b]*/g;
const codes = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const edge = /^\s*─{8}/;

export function draftIn(painted) {
  const lines = painted.split(/\r?\n/).map((line) => line.replace(suggestion, "").replace(codes, ""));
  const edges = lines.flatMap((line, index) => (edge.test(line) ? [index] : []));
  if (edges.length < 2) return "";
  return lines.slice(edges.at(-2) + 1, edges.at(-1)).join("\n").replace(/^\s*[❯!]/, "").trim();
}

export async function hasDraft(bot) {
  if (bot.agent !== "claude") return false;
  const screen = await exec("perl", ["-e", watch, "hc", "attach", "--observe", "--", bot.address]);
  if (screen.stdout) return draftIn(screen.stdout) !== "";
  return screen.code === notFound || screen.stderr ? false : null;
}
