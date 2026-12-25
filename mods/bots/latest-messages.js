import { exec, setShared, shared, terminals } from "herdr";
import { antigravityFolder, conversationsOf } from "./antigravity.js";
import { birthOf, since } from "./birth.js";
import { ChatCalls } from "./chat-calls.js";
import { devinDatabase } from "./devin.js";
import { droidProject } from "./droid.js";
import { linesOf } from "./older-lines.js";
import { writesSilently } from "./team.js";
import { parsers, projectFolder, readConverted, readTranscript } from "./transcript.js";

const linesRead = 60;
const linesOfPart = 500;
const mostParts = 8;

const marksOfFiles = String.raw`
use strict;
use Time::HiRes qw(stat);
${conversationsOf}
my ($database, $antigravity, @folders) = @ARGV;
my $conversations = conversations_of($antigravity, @folders[grep { $_ % 3 == 0 } 0 .. $#folders]);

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
  push @marks, map { mark($_) } @{$conversations->{$own} // []};
  print join("\t", @marks), "\0";
}
print $shared, "\0";
`;

const hasMessage = ({ agent, content }) => (content.items ?? parsers[agent](content.lines)).some((item) => item.kind !== "event");

async function lastMessageBefore(bot, birth) {
  const lines = linesOf(bot);
  const parts = [];
  let cursor = await lines.first();
  let found;
  let reply;
  while (parts.length < mostParts && !lines.isStart(cursor)) {
    const part = await lines.read(cursor, linesOfPart);
    parts.push(part);
    cursor = part.next;
    if (!hasMessage(part)) continue;
    const items = (await lines.compose(parts)).filter(since(birth));
    found = items.findLast((item) => item.kind !== "event");
    reply = items.findLast((item) => item.kind === "reply");
    if (reply && items.slice(0, items.indexOf(reply)).some((item) => item.kind === "mine")) return { ...found, answeredAt: reply.time };
  }
  return found && { ...found, answeredAt: reply?.time };
}

const processOf = (bot) => terminals().find((terminal) => terminal.address === bot.address)?.foreground?.pid ?? "";

async function readMarks(bots) {
  const folders = bots.flatMap(({ folder }) => [folder, projectFolder(folder), droidProject(folder)]);
  const result = await exec("perl", ["-e", marksOfFiles, devinDatabase(), antigravityFolder(), ...folders]).catch(() => ({ code: 1 }));
  if (result.code) return new Map();
  const marks = result.stdout.split("\0");
  if (marks.length !== bots.length + 2) return new Map();
  const agents = shared("bots.agents") ?? {};
  return new Map(bots.map((bot, index) => [bot.name, [agents[bot.name], processOf(bot), marks[index], agents[bot.name] === "devin" ? marks[bots.length] : ""].join("\n")]));
}

export class LatestMessages {
  constructor() {
    this.calls = new ChatCalls();
    this.missed = new Set();
    this.marks = new Map();
    this.emptyMarks = new Map();
    this.bots = [];
    this.shown = {};
    this.readings = 0;
    this.shownReading = 0;
    this.earlier = new Map();
    this.older = new Map();
  }

  isSame(bot, marks) {
    return !this.missed.has(bot.name) && marks.has(bot.name) && marks.get(bot.name) === this.marks.get(bot.name) && !writesSilently(bot);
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
    this.shown = this.shownOf(found);
    return this.shown;
  }

  readingOfEarlier(bot, birth) {
    const key = JSON.stringify([bot.name, shared("bots.agents")?.[bot.name], birth]);
    if (this.earlier.has(key)) return this.earlier.get(key);
    const reading = { isDone: false, item: undefined };
    this.earlier.set(key, reading);
    reading.done = lastMessageBefore(bot, birth).then((item) => {
      Object.assign(reading, { isDone: true, item });
      if (this.older.get(bot.name) === reading) this.showLate(bot.name, item);
    }).catch(() => {
      this.earlier.delete(key);
    });
    return reading;
  }

  showLate(name, item) {
    const shown = this.shown[name];
    if (shown && (shown.answeredAt || !item?.answeredAt)) return;
    this.shown[name] = shown ? { ...shown, answeredAt: item.answeredAt } : item;
    setShared("bots.lateMessages", (shared("bots.lateMessages") ?? 0) + 1);
  }

  shownOf(found) {
    return Object.fromEntries(found.flatMap(([name, { item }]) => {
      const reading = this.older.get(name);
      if (!reading || item?.answeredAt) return [[name, item]];
      if (!reading.isDone) return item ? [[name, item]] : [];
      return [[name, item ? { ...item, answeredAt: reading.item?.answeredAt } : reading.item]];
    }));
  }

  async followCalls(bot, items) {
    try {
      await this.calls.follow(bot, items);
      this.missed.delete(bot.name);
    } catch {
      this.missed.add(bot.name);
    }
  }

  async readLast(bot) {
    const before = this.shown[bot.name];
    const [items, birth] = await Promise.all([readTranscript(bot, linesRead, readConverted), birthOf(bot.folder)]);
    await this.followCalls(bot, items.filter(since(birth)));
    const recent = [before, ...items.filter((found) => found.kind !== "event")].filter(Boolean).findLast(since(birth));
    const reply = items.findLast((found) => found.kind === "reply" && since(birth)(found));
    const answeredAt = reply?.time ?? (before && since(birth)(before) ? before.answeredAt : undefined);
    const isAnswered = Boolean(recent) && (Boolean(answeredAt) || recent.kind === "reply");
    if (isAnswered) this.older.delete(bot.name);
    if (!isAnswered) this.older.set(bot.name, this.readingOfEarlier(bot, birth));
    return { item: recent && { ...recent, answeredAt }, isEmpty: items.every((found) => found.switched) };
  }
}
