import { exec, shared } from "herdr";
import { birthOf, since } from "./birth.js";
import { devinDatabase } from "./devin.js";
import { droidProject } from "./droid.js";
import { writesSilently } from "./team.js";
import { projectFolder, readTranscript } from "./transcript.js";

const linesRead = 60;

const marksOfFiles = String.raw`
use strict;
use Time::HiRes qw(stat);
my ($database, @folders) = @ARGV;

sub mark {
  my ($path) = @_;
  my @found = stat $path or return "";
  return join(" ", $path, @found[0, 1, 7, 9]);
}

my $shared = join(" ", map { mark($_) } $database, "$database-wal");
while (my ($own, $claude, $droid) = splice(@folders, 0, 3)) {
  my @marks = (mark("$own/.herdr-bot.json"));
  for my $folder ($claude, $droid) {
    opendir(my $entries, $folder) or next;
    push @marks, map { mark("$folder/$_") } sort grep { /\.jsonl$/ } readdir $entries;
  }
  print join("\t", @marks), "\0";
}
print $shared, "\0";
`;

async function readMarks(bots) {
  const folders = bots.flatMap(({ folder }) => [folder, projectFolder(folder), droidProject(folder)]);
  const result = await exec("perl", ["-e", marksOfFiles, devinDatabase(), ...folders]).catch(() => ({ code: 1 }));
  if (result.code) return new Map();
  const marks = result.stdout.split("\0");
  const agents = shared("bots.agents") ?? {};
  return new Map(bots.map(({ name }, index) => [name, [agents[name], marks[index], agents[name] === "devin" ? marks[bots.length] : ""].join("\n")]));
}

export class LatestMessages {
  constructor() {
    this.marks = new Map();
  }

  isSame(bot, marks) {
    return marks.has(bot.name) && marks.get(bot.name) === this.marks.get(bot.name) && !writesSilently(bot);
  }

  async read(bots, before) {
    const marks = await readMarks(bots);
    const found = await Promise.all(bots.map(async (bot) => [bot.name, this.isSame(bot, marks) ? before[bot.name] : await this.readLast(bot, before[bot.name])]));
    this.marks = marks;
    return Object.fromEntries(found);
  }

  async readLast(bot, before) {
    const [items, birth] = await Promise.all([readTranscript(bot, linesRead), birthOf(bot.folder)]);
    return [before, ...items.filter((item) => item.kind !== "event")].filter(Boolean).findLast(since(birth));
  }
}
