import { exec } from "herdr";

export const watch = String.raw`
use strict;
use IO::Select;
use Time::HiRes qw(time);
my ($longest, $quiet) = (1, 0.05);
open(STDIN, "<", "/dev/null");
my $process = open(my $screen, "-|", @ARGV) or exit 127;
my $ready = IO::Select->new($screen);
my ($text, $end) = ("", time + $longest);
while ((my $left = $end - time) > 0) {
  my $edges = () = $text =~ /(?:\xe2\x94\x80){8,}/g;
  last unless $ready->can_read($edges >= 2 && $quiet < $left ? $quiet : $left);
  sysread($screen, $text, 65536, length $text) or last;
}
kill "TERM", $process;
print $text;`;
const notFound = 127;
const suggestion = /(?:\x1b\[7m[^\x1b]\x1b\[0m)?\x1b\[2(?:;[\d;]*)?m[^\x1b]*/g;
const codes = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const edge = /^\s*─{8}/;

export function draftIn(painted) {
  const lines = painted.split(/\r?\n/).map((line) => line.replace(suggestion, "").replace(codes, ""));
  const edges = lines.flatMap((line, index) => (edge.test(line) ? [index] : []));
  if (edges.length < 2) return null;
  return lines.slice(edges.at(-2) + 1, edges.at(-1)).join("\n").replace(/^\s*[❯!]/, "").trim();
}

export async function readDraft(bot) {
  if (bot.agent !== "claude") return "none";
  const screen = await exec("perl", ["-e", watch, "hc", "attach", "--observe", "--", bot.address]);
  if (screen.code === notFound) return "none";
  if (!screen.stdout) return screen.stderr ? "unclear" : "unread";
  const draft = draftIn(screen.stdout);
  if (draft === null) return "unclear";
  return draft ? "text" : "none";
}
