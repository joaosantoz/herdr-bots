import { exec } from "herdr";
import { antigravityPlace, findAntigravityLines, linesNearStep } from "./antigravity.js";
import { birthOf, since } from "./birth.js";
import { findInDevin, readDevin } from "./devin.js";
import { droidProject } from "./droid.js";
import { bytePattern, matcher, sqlPatterns } from "./matching.js";
import { sideTalksIn } from "./side-talks.js";
import { agentMark, foldedItems, hiddenPrompts, parsers, projectFolder } from "./transcript.js";

const mostFound = 40;
const linesAround = 200;

const findLines = String.raw`
use strict;
my ($skipped, $limit, $folder, $hidden, $count, @projects) = @ARGV;
my %skipped = map { $_ => 1 } split /\n/, $skipped;
my @words = map { qr/$_/ } splice(@projects, 0, $count);
my $value = qr/(?:[^"\\]++|\\.)*+/s;
my @files;
for my $project (@projects) {
  opendir(my $entries, $project) or next;
  push @files, map { ["$project/$_", (stat "$project/$_")[9]] } grep { /\.jsonl$/ && !$skipped{"$project/$_"} } readdir $entries;
}
@files = sort { $b->[1] <=> $a->[1] } @files;
my @found;

sub without_pictures {
  my ($text) = @_;
  my $mark = qr/\\n|\s|<\/?pasted_content(?: id=\\"[^"]*")?>/;
  my $message = $text =~ s/^(?:\[Image #\d+\](?:$mark)*)+(?=<hc from=)//r;
  return $message =~ /<\/hc>(?:$mark)*$/ && rindex($message, "<hc from=") == 0 ? $message : $text;
}

sub is_prompt {
  my ($line, $opening, $human) = @_;
  return 0 if $line =~ /"isMeta":true|"systemNotice":true|"origin":\{"kind":"peer"/;
  return 0 if !$human && $opening =~ /${agentMark}/;
  return without_pictures($opening) !~ /^(?:$|<hc from=|\[Request interrupted)/;
}

sub without_quote {
  my ($text) = @_;
  my $words = qr/(?:[^\\]++|\\[^n])*+/;
  my ($start, $count) = $text =~ /^((?:\\n|\s|<pasted_content id=\\"[^"]*">)*\[reply to [^\\]+ #\S+ of [^\s\\]+, (\d{1,4}) lines?\]\\n)/ or return $text;
  my $rest = substr($text, length $start);
  return $rest =~ s/^\(The user replies$words\\n(?:>$words\\n){$count}// ? $rest : $text;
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
      my $human = $line =~ /"origin":\{"kind":"human"/;
      my $index = 0;
      @texts = grep { my $isTyped = $human && !$index; $index++; $isTyped || !/^<system-reminder>/ } $line =~ /"(?:text|content|prompt)":"($value)/g;
      my $opening = $texts[0] // "";
      $opening =~ s/^(?:\\n|\s|<pasted_content id=\\"[^"]*">)+//;
      next unless is_prompt($line, $opening, $human);
      $folded = $opening =~ /$hidden/;
    }
    next if $folded || grep { $line !~ $_ } @words;
    @texts = $line =~ /"text":"($value)/g unless $typed;
    my $text = join("\n", @texts);
    $text = without_quote($text) if $typed;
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

const findPlace = String.raw`
use strict;
my ($skipped, $folder, $time, $id, $entry, @projects) = @ARGV;
my %skipped = map { $_ => 1 } split /\n/, $skipped;
my ($closest, $place) = ("", "");
for my $project (@projects) {
  opendir(my $entries, $project) or next;
  for my $name (grep { /\.jsonl$/ && !$skipped{"$project/$_"} } readdir $entries) {
    open(my $file, "<", "$project/$name") or next;
    my $owned = 0;
    while (my $line = <$file>) {
      if (!$owned && $line =~ /"cwd":"((?:[^"\\]++|\\.)*+)"/) {
        last if $1 ne $folder;
        $owned = 1;
      }
      next unless $owned && $line =~ /"type":"(?:user|assistant|queued_command|message)"/;
      if ($line =~ /"(?:uuid|id)":"(\Q$id\E|\Q$entry\E)"/) {
        print "$project/$name\t$1\n";
        exit;
      }
      my ($written) = $line =~ /"timestamp":"([^"]*)"/;
      next unless defined $written && $written le $time && $written gt $closest;
      my ($own) = $line =~ /"uuid":"([^"]*)"/;
      ($own) = $line =~ /"id":"([^"]*)"/ unless defined $own;
      ($closest, $place) = ($written, "$project/$name\t$own\n") if defined $own;
    }
  }
}
print $place;`;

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

async function findInFiles(agent, project, folder, words, skipped = []) {
  const patterns = words.map(bytePattern);
  const lines = await perl(findLines, [skipped.join("\n"), mostFound, JSON.stringify(folder).slice(1, -1), hiddenPrompts, patterns.length, ...patterns, project]);
  return lines.flatMap((line) => foundInLine(agent, line));
}

const findInAntigravity = async (folder, words) => (await findAntigravityLines(folder, words.map(bytePattern), hiddenPrompts, mostFound)).flatMap((line) => foundInLine("antigravity", line));

export async function findSaved(folder, words) {
  const { matches } = matcher(words);
  const found = await Promise.all([
    sideTalksIn(projectFolder(folder)).then((skipped) => findInFiles("claude", projectFolder(folder), folder, words, skipped)),
    findInFiles("droid", droidProject(folder), folder, words),
    findInAntigravity(folder, words),
    findInDevin(folder, sqlPatterns(words), hiddenPrompts, mostFound),
  ]);
  const messages = found.flat().filter(since(await birthOf(folder))).filter((item) => isMessage(item) && matches(item.text));
  return [...new Map(messages.map((item) => [`${item.id} ${item.time}`, item])).values()];
}

async function itemsNear(folder, source) {
  if (source.agent === "devin") return readDevin(folder, linesAround * 2, source.session, String(source.entry));
  if (source.agent === "antigravity") return parsers.antigravity(await linesNearStep(source.path, source.entry, linesAround));
  return parsers[source.agent](await perl(linesNear, [source.path, source.entry, linesAround]));
}

export async function placeOf(folder, { id, time }) {
  const [, session, node] = id.match(/^devin-(.+)-(\d+)$/) ?? [];
  if (session) return { agent: "devin", session, entry: Number(node) };
  if (id.startsWith("antigravity-")) return antigravityPlace(folder, id);
  const projects = { claude: projectFolder(folder), droid: droidProject(folder) };
  const [found] = await perl(findPlace, [(await sideTalksIn(projects.claude)).join("\n"), JSON.stringify(folder).slice(1, -1), time, id, id.replace(/-\d+$/, ""), ...Object.values(projects)]);
  if (!found) return null;
  const [path, entry] = found.split("\t");
  return { agent: path.startsWith(`${projects.droid}/`) ? "droid" : "claude", path, entry };
}

export async function readNear(bot, source) {
  const items = await itemsNear(bot.folder, source);
  return foldedItems(bot.name, items.filter(since(await birthOf(bot.folder))));
}
