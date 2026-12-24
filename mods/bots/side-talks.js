import { exec } from "herdr";

const sideTalksOf = String.raw`
use strict;
my @side = ("sdk-cli");
my %side = map { $_ => 1 } @side;
for my $path (@ARGV) {
  open(my $file, "<", $path) or next;
  my ($bytes, $is_side, $is_other) = (0, 0, 0);
  while (my $line = <$file>) {
    $bytes += length $line;
    while ($line =~ /"entrypoint":"([^"]*)"/g) {
      $side{$1} ? ($is_side = 1) : ($is_other = 1);
    }
    last if $is_other || (!$is_side && $bytes > 1_048_576);
  }
  my $verdict = $is_other || (!$is_side && $bytes > 1_048_576) ? "shown" : $is_side ? "side" : "";
  print "$verdict\t$path\n" if $verdict;
}`;

const alwaysShown = new Set();

export async function withoutSideTalks(paths) {
  const unknown = [...new Set(paths)].filter((path) => !alwaysShown.has(path));
  if (!unknown.length) return paths;
  const result = await exec("perl", ["-e", sideTalksOf, ...unknown]).catch(() => ({ code: 1 }));
  if (result.code !== 0) return paths;
  const verdicts = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t"));
  verdicts.filter(([verdict]) => verdict === "shown").forEach(([, path]) => alwaysShown.add(path));
  const side = new Set(verdicts.filter(([verdict]) => verdict === "side").map(([, path]) => path));
  return paths.filter((path) => !side.has(path));
}

export async function sideTalksIn(project) {
  const listing = await exec("ls", [project]).catch(() => ({ code: 1 }));
  if (listing.code !== 0) return [];
  const paths = listing.stdout.split("\n").filter((name) => name.endsWith(".jsonl")).map((name) => `${project}/${name}`);
  const shown = new Set(await withoutSideTalks(paths));
  return paths.filter((path) => !shown.has(path));
}
