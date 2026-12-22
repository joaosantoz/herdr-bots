import { exec } from "herdr";
import { findInDevin, readDevin } from "./devin.js";
import { droidProject } from "./droid.js";
import { bytePattern, matcher, sqlPatterns } from "./matching.js";
import { foldedItems, hiddenPrompts, parsers, projectFolder } from "./transcript.js";

const mostFound = 40;
const linesAround = 200;

const findLines = String.raw`
use strict;
my ($limit, $folder, $hidden, $count, @projects) = @ARGV;
my @words = map { qr/$_/ } splice(@projects, 0, $count);
my $value = qr/(?:[^"\\]++|\\.)*+/s;
my @files;
for my $project (@projects) {
  opendir(my $entries, $project) or next;
  push @files, map { ["$project/$_", (stat "$project/$_")[9]] } grep { /\.jsonl$/ } readdir $entries;
}
@files = sort { $b->[1] <=> $a->[1] } @files;
my @found;

sub is_prompt {
  my ($line, $opening) = @_;
  return 0 if $line =~ /"isMeta":true|"systemNotice":true|"origin":\{"kind":"peer"/;
  return $opening !~ /^(?:$|<[a-z-]+>|<hc from=|\[Request interrupted)/;
}

for my $entry (@files) {
  my ($path, $changed) = @$entry;
  my ($second, $minute, $hour, $day, $month, $year) = gmtime($changed + 1);
  my $newest = sprintf("%04d-%02d-%02dT%02d:%02d:%02d", $year + 1900, $month + 1, $day, $hour, $minute, $second);
  last if @found >= $limit && $found[-1][0] gt $newest;
  open(my $file, "<", $path) or next;
  my ($owned, $folded, @hits) = (0, 0);
  while (my $line = <$file>) {
    if (!$owned && $line =~ /"cwd":"($value)"/) {
      last if $1 ne $folder;
      $owned = 1;
    }
    next unless $owned && $line =~ /"type":"(?:user|assistant|queued_command|message)"/;
    my $typed = $line =~ /"type":"(?:user|queued_command)"|"role":"user"/;
    next if $typed && index($line, '"tool_use_id":') >= 0;
    next if !$typed && ($folded || index($line, '"type":"text"') < 0);
    next if $line =~ /"isSidechain":true|"visibility":"llm_only"/;
    my @texts;
    if ($typed) {
      @texts = grep { !/^<system-reminder>/ } $line =~ /"(?:text|content|prompt)":"($value)/g;
      my $opening = $texts[0] // "";
      $opening =~ s/^(?:\\n|\s|<pasted_content id=\\"[^"]*">)+//;
      next unless is_prompt($line, $opening);
      $folded = $opening =~ /$hidden/;
    }
    next if $folded || grep { $line !~ $_ } @words;
    @texts = $line =~ /"text":"($value)/g unless $typed;
    my $text = join("\n", @texts);
    next if grep { $text !~ $_ } @words;
    my ($time) = $line =~ /"timestamp":"([^"]*)"/;
    $line =~ s/"data":"[^"]*"/"data":""/g;
    chomp $line;
    push @hits, [$time // "", $path, $line];
    shift @hits if @hits > $limit;
  }
  @found = sort { $b->[0] cmp $a->[0] } @found, @hits;
  splice(@found, $limit) if @found > $limit;
}
my $space = 6_000_000;
for my $hit (@found) {
  $space -= length $hit->[2];
  last if $space < 0;
  print "$hit->[1]\t$hit->[2]\n";
}`;

const linesNear = String.raw`
use strict;
my ($path, $id, $around) = @ARGV;
my (@before, @after, $target);
open(my $file, "<", $path) or die "Couldn't open the conversation\n";
while (my $line = <$file>) {
  next unless $line =~ /"type":"(?:user|assistant|queued_command|message)"/;
  $line =~ s/"data":"[^"]*"/"data":""/g;
  if (defined $target) {
    push @after, $line;
    last if @after >= $around;
    next;
  }
  if ($line =~ /"(?:uuid|id)":"\Q$id\E"/) {
    $target = $line;
    next;
  }
  push @before, $line;
  shift @before if @before > $around;
}
exit unless defined $target;
my ($space_before, $space_after) = (3_000_000, 3_000_000);
my $start = @before;
$start-- while $start > 0 && ($space_before -= length $before[$start - 1]) > 0;
my $end = 0;
$end++ while $end < @after && ($space_after -= length $after[$end]) > 0;
print @before[$start .. $#before], $target, @after[0 .. $end - 1];`;

async function perl(script, values) {
  const result = await exec("perl", ["-e", script, ...values.map(String)]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout.split("\n").filter(Boolean);
}

const isMessage = (item) => item.kind === "mine" || item.kind === "reply";

const entryId = ({ kind, id }) => (kind === "reply" ? id.slice(0, id.lastIndexOf("-")) : id);

function foundInLine(agent, output) {
  const separator = output.indexOf("\t");
  const path = output.slice(0, separator);
  return parsers[agent]([output.slice(separator + 1)]).map((item) => ({ ...item, source: { agent, path, entry: entryId(item) } }));
}

async function findInFiles(agent, project, folder, words) {
  const patterns = words.map(bytePattern);
  const lines = await perl(findLines, [mostFound, JSON.stringify(folder).slice(1, -1), hiddenPrompts, patterns.length, ...patterns, project]);
  return lines.flatMap((line) => foundInLine(agent, line));
}

export async function findSaved(folder, words) {
  const { matches } = matcher(words);
  const found = await Promise.all([
    findInFiles("claude", projectFolder(folder), folder, words),
    findInFiles("droid", droidProject(folder), folder, words),
    findInDevin(folder, sqlPatterns(words), hiddenPrompts, mostFound),
  ]);
  const messages = found.flat().filter((item) => isMessage(item) && matches(item.text));
  return [...new Map(messages.map((item) => [`${item.id} ${item.time}`, item])).values()];
}

async function itemsNear(folder, source) {
  if (source.agent === "devin") return readDevin(folder, linesAround * 2, source.session, String(source.entry));
  return parsers[source.agent](await perl(linesNear, [source.path, source.entry, linesAround]));
}

export const readNear = async (bot, source) => foldedItems(bot.name, await itemsNear(bot.folder, source));
