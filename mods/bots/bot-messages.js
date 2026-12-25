import { exec, shared, terminals } from "herdr";
import { antigravityFolder, conversationsOf } from "./antigravity.js";
import { droidProject } from "./droid.js";
import { botsRoot } from "./team.js";
import { parsers, projectFolder } from "./transcript.js";

const newMessages = String.raw`
use strict;
${conversationsOf}
my ($since, $antigravity, $count, @rest) = @ARGV;
my @folders = splice(@rest, 0, $count);
my %positions = @rest;
my $conversations = conversations_of($antigravity, map { /^antigravity:(.*)/s ? $1 : () } @folders);
my $space = 300_000;
for my $folder (@folders) {
  my ($own) = $folder =~ /^antigravity:(.*)/s;
  my @paths = @{$conversations->{$own // ""} // []};
  if (!defined $own) {
    opendir(my $entries, $folder) or next;
    @paths = map { "$folder/$_" } sort grep { /\.jsonl$/ } readdir $entries;
  }
  for my $path (@paths) {
    my ($size, $changed) = (stat $path)[7, 9];
    my $position = $positions{$path} // 0;
    $position = 0 if $position > $size;
    next if $position == $size || $changed < $since;
    open(my $file, "<", $path) or next;
    seek $file, $position, 0;
    while (my $line = <$file>) {
      last if substr($line, -1) ne "\n";
      $position += length $line;
      next if index($line, '"kind":"peer"') < 0 && index($line, '<hc from=') < 0;
      next if $line !~ /"type":"(?:user|queued_command|message|USER_INPUT)"/ || index($line, '"tool_use_id":') >= 0;
      $line =~ s/"data":"[A-Za-z0-9+\/=]*"/"data":""/g;
      print "line\t$folder\t$line";
      last if ($space -= length $line) < 0;
    }
    print "position\t$path\t$position\n";
    if ($space < 0) {
      print "more\t\t\n";
      exit;
    }
  }
}`;

const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

const botNames = () => Object.keys(shared("bots.agents") ?? {});

const foldersOf = (name) => {
  const folder = `${botsRoot()}/${name}`;
  return [
    { path: projectFolder(folder), bot: name, agent: "claude" },
    { path: droidProject(folder), bot: name, agent: "droid" },
    { path: `antigravity:${folder}`, bot: name, agent: "antigravity" },
  ];
};

function isOtherTerminal(address, name, open) {
  const terminal = open.find((candidate) => candidate.state === "live" && candidate.address === address);
  return Boolean(terminal) && (terminal.name !== name || terminal.cwd !== `${botsRoot()}/${name}`);
}

function withoutSent(items, cards) {
  const unmatched = cards.map((card) => ({ to: card.to, text: singleSpaced(card.text) }));
  return items.filter((item) => {
    if (!item.sent) return true;
    const index = unmatched.findIndex((card) => card.to === item.sent.to && card.text === singleSpaced(item.sent.text));
    if (index < 0) return true;
    unmatched.splice(index, 1);
    return false;
  });
}

export class BotMessages {
  constructor() {
    this.positions = new Map();
    this.received = new Map();
  }

  async refresh(since) {
    const folders = new Map(botNames().flatMap(foldersOf).map((folder) => [folder.path, folder]));
    if (!folders.size) return;
    const start = Math.floor(Date.parse(since) / 1000);
    for (;;) {
      const result = await exec("perl", ["-e", newMessages, String(start), antigravityFolder(), String(folders.size), ...folders.keys(), ...[...this.positions].flat().map(String)]);
      if (result.code) throw new Error(result.stderr.trim());
      const rows = result.stdout.split("\n").filter(Boolean).map((row) => row.split("\t"));
      rows.filter(([kind]) => kind === "line").forEach(([, path, ...line]) => this.keep(folders.get(path), line.join("\t")));
      rows.filter(([kind]) => kind === "position").forEach(([, path, position]) => this.positions.set(path, Number(position)));
      if (!rows.some(([kind]) => kind === "more")) return;
    }
  }

  keep({ bot, agent }, line) {
    parsers[agent]([line]).filter((item) => item.message).forEach((item) => this.received.set(item.id, { bot, item }));
  }

  senderOf(item, bot, team) {
    const names = team.names.filter((name) => name !== bot);
    if (names.includes(item.message.from)) return item.message.from;
    const [, address, name] = item.message.from.match(/^(\S+) (\S+)$/) ?? [];
    return names.includes(name) && !isOtherTerminal(address, name, team.terminals) ? name : null;
  }

  cards() {
    const team = { names: botNames(), terminals: terminals() };
    return [...this.received.values()].flatMap(({ bot, item }) => {
      const from = this.senderOf(item, bot, team);
      return from ? [{ kind: "message", id: item.id, time: item.time, from, to: bot, text: item.message.text }] : [];
    });
  }

  receivedBy(name) {
    return this.cards().filter((card) => card.to === name);
  }

  sentBy(name) {
    return this.cards().filter((card) => card.from === name);
  }

  placedIn(name, items, end = "9999") {
    if (!items.length) return items;
    const cards = this.cards().filter((card) => [card.from, card.to].includes(name) && card.time >= items[0].time && card.time <= end);
    const ids = new Set(cards.map((card) => card.id));
    const placed = withoutSent(items.filter((item) => !ids.has(item.id)), cards.filter((card) => card.from === name));
    cards.sort((first, second) => first.time.localeCompare(second.time)).forEach((card) => {
      const next = placed.findIndex((item) => item.time > card.time);
      placed.splice(next < 0 ? placed.length : next, 0, card);
    });
    return placed;
  }
}
