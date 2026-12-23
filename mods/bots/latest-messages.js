import { exec, shared, terminals } from "herdr";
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
  return join(" ", $path, $found[7], sprintf("%.7f", $found[10]));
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

const processOf = (bot) => terminals().find((terminal) => terminal.address === bot.address)?.foreground?.pid ?? "";

async function readMarks(bots) {
  const folders = bots.flatMap(({ folder }) => [folder, projectFolder(folder), droidProject(folder)]);
  const result = await exec("perl", ["-e", marksOfFiles, devinDatabase(), ...folders]).catch(() => ({ code: 1 }));
  if (result.code) return new Map();
  const marks = result.stdout.split("\0");
  if (marks.length !== bots.length + 2) return new Map();
  const agents = shared("bots.agents") ?? {};
  return new Map(bots.map((bot, index) => [bot.name, [agents[bot.name], processOf(bot), marks[index], agents[bot.name] === "devin" ? marks[bots.length] : ""].join("\n")]));
}

export class LatestMessages {
  constructor() {
    this.marks = new Map();
    this.emptyMarks = new Map();
    this.bots = [];
    this.shown = {};
    this.readings = 0;
    this.shownReading = 0;
  }

  isSame(bot, marks) {
    return marks.has(bot.name) && marks.get(bot.name) === this.marks.get(bot.name) && !writesSilently(bot);
  }

  async read(bots) {
    this.bots = bots;
    this.readings += 1;
    const reading = this.readings;
    const { emptyMarks } = this;
    const marks = await readMarks(bots);
    const found = await Promise.all(bots.map(async (bot) => [bot.name, this.isSame(bot, marks) ? { item: this.shown[bot.name] } : await this.readLast(bot)]));
    if (reading < this.shownReading) return this.read(this.bots);
    this.shownReading = reading;
    const empty = new Set(found.filter(([, { isEmpty }]) => isEmpty).map(([name]) => name));
    const isUncertain = ([name, mark]) => empty.has(name) && emptyMarks.get(name) !== mark;
    this.marks = new Map([...marks].filter((entry) => !isUncertain(entry)));
    this.emptyMarks = new Map([...marks].filter(isUncertain));
    this.shown = Object.fromEntries(found.map(([name, { item }]) => [name, item]));
    return this.shown;
  }

  async readLast(bot) {
    const before = this.shown[bot.name];
    const [items, birth] = await Promise.all([readTranscript(bot, linesRead), birthOf(bot.folder)]);
    const item = [before, ...items.filter((found) => found.kind !== "event")].filter(Boolean).findLast(since(birth));
    return { item, isEmpty: items.every((found) => found.switched) };
  }
}
