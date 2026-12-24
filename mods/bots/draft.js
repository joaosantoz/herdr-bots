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
const edge = /^─{8}/;
const scrolledEdge = /^─── [↑↓] \d+ more ─/;
const sign = /^[❯!](?=\s|$)/;

const linesOf = (painted) => painted.split(/\r?\n/).map((line) => line.replace(suggestion, "").replace(codes, ""));

export const hasBox = (painted) => draftIn(painted) !== null || linesOf(painted).some((line) => scrolledEdge.test(line));

export function draftIn(painted) {
  const lines = linesOf(painted);
  const edges = lines.flatMap((line, index) => (edge.test(line) || scrolledEdge.test(line) ? [index] : []));
  if (edges.length < 2) return null;
  const [top, bottom] = edges.slice(-2);
  if ([top, bottom].some((index) => scrolledEdge.test(lines[index]))) return lines.slice(top, bottom + 1).join("\n");
  const box = lines.slice(top + 1, bottom).join("\n");
  return sign.test(box) ? box.replace(/^❯/, "").trim() : null;
}

export const canReadBox = (bot) => bot.agent === "claude";

export async function readDraft(bot) {
  if (!canReadBox(bot)) return "none";
  const screen = await exec("perl", ["-e", watch, "hc", "attach", "--observe", "--", bot.address]);
  if (screen.code === notFound) return "none";
  const draft = draftIn(screen.stdout);
  if (draft === null) return "unknown";
  return draft ? "text" : "none";
}
