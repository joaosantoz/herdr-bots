import { exec } from "herdr";
import { antigravityKinds, antigravitySessions } from "./antigravity.js";
import { birthOf, isFrom } from "./birth.js";
import { devinSessions, hasDevinNode, readDevinPart } from "./devin.js";
import { droidProject, droidSessions } from "./droid.js";
import { agentsOf, claudeTranscripts, joinConversations, parsers, readTranscript, shortValues } from "./transcript.js";

const linesBefore = String.raw`
use strict;
my ($limit, $types, $longest, $path, $end, $inode, $mark) = @ARGV;
my ($block, $space) = (1_048_576, 4_000_000);
${shortValues}
exit 3 if !-e $path;
open(my $file, "<", $path) or die "Couldn't open the conversation\n";
my @found = stat $file;

sub mark_at {
  my ($place) = @_;
  my $from = $place > 64 ? $place - 64 : 0;
  seek $file, $from, 0;
  read $file, my $text, $place - $from;
  return unpack("H*", $text);
}

exit 3 if $inode ne "" && ($found[1] ne $inode || $found[7] < $end || mark_at($end) ne $mark);
my ($position, $buffer) = ($inode eq "" ? $found[7] : $end, "");

sub last_line {
  for (;;) {
    my $cut = rindex($buffer, "\n", length($buffer) - 2);
    return $cut + 1 if $cut >= 0 && length($buffer) > 1;
    return 0 if $position == 0;
    my $size = $position < $block ? $position : $block;
    $position -= $size;
    seek $file, $position, 0;
    read $file, my $text, $size;
    $buffer = $text . $buffer;
  }
}

my $first = last_line();
substr($buffer, $first) = "" if substr($buffer, -1) ne "\n";
$end = $position + length $buffer;
my (@kept, $messages);
while ($messages < $limit && ($position > 0 || length $buffer)) {
  my $start = last_line();
  my $line = substr($buffer, $start);
  if ($line =~ /"type":"(?:$types)"/) {
    $line =~ s/"data":"[A-Za-z0-9+\/=]*"/"data":""/g;
    my $is_step = index($line, '"tool_use_id":') >= 0 || (index($line, '"type":"tool_use"') >= 0 && index($line, '"type":"text"') < 0);
    $line = with_short_values($line) if $longest && $is_step && length $line > $longest;
    last if ($space -= length $line) < 0 && $messages;
    push @kept, $line;
    $messages++ if index($line, '"type":"agent_turn_outcome"') < 0;
  }
  substr($buffer, $start) = "";
}
my $next = $position + length $buffer;
print join("\t", $found[1], $end, mark_at($end), $next, mark_at($next)), "\n", reverse @kept;`;

const kindsOfFile = { claude: ["user|assistant|queued_command", "3000"], droid: ["message|agent_turn_outcome", "0"], antigravity: [antigravityKinds, "0"] };
const fileChanged = 3;
const timeIn = (line) => line?.match(/"(?:timestamp|created_at)":"([^"]*)"/)?.[1];

export class ConversationChanged extends Error {}

async function partOfFile(agent, path, place, limit) {
  const { end = "", inode = "", mark = "" } = place ?? {};
  const result = await exec("perl", ["-e", linesBefore, String(limit), ...kindsOfFile[agent], path, String(end), inode, mark]);
  if (result.code === fileChanged) throw new ConversationChanged("The file of the conversation changed");
  if (result.code) throw new Error(result.stderr.trim());
  const [header, ...lines] = result.stdout.split("\n").filter(Boolean);
  const [node, start, startMark, next, nextMark] = header.split("\t");
  const times = lines.map(timeIn).filter(Boolean);
  return {
    content: { lines },
    count: lines.length,
    start: { end: Number(start), inode: node, mark: startMark },
    next: Number(next) > 0 ? { end: Number(next), inode: node, mark: nextMark } : null,
    oldest: times[0] ?? "",
    newest: times.at(-1) ?? "",
  };
}

async function partOfDevin(folder, session, place, limit) {
  const { items, ...part } = await readDevinPart(folder, session, place, limit);
  if (place !== null && !part.count && !(await hasDevinNode(folder, session, place.after))) throw new ConversationChanged("The conversation is gone");
  return { ...part, content: { items } };
}

const sourcesOf = {
  claude: (bot) => claudeTranscripts(bot),
  droid: (bot) => droidSessions(bot.folder, 1000000),
  antigravity: (bot) => antigravitySessions(bot.folder),
  devin: (bot) => devinSessions(bot.folder),
};

const readPart = (agent, folder, source, place, limit) => (agent === "devin" ? partOfDevin(folder, source, place, limit) : partOfFile(agent, source, place, limit));

const unread = "9999";

const newestUnread = (streams) => streams.toSorted((first, second) => (first.reached > second.reached ? -1 : Number(first.reached < second.reached)))[0];

function streamAfter(stream, part, birth) {
  const reached = part.oldest || stream.reached;
  if (birth && reached !== unread && !isFrom(reached, birth)) return null;
  if (part.next !== null) return { ...stream, place: part.next, reached };
  const sources = stream.sources.slice(1);
  return sources.length ? { ...stream, sources, place: null, reached } : null;
}

function itemsOf(agent, parts) {
  const sources = [...new Set(parts.map((part) => part.source))].reverse();
  return joinConversations(sources.map((source) => {
    const own = parts.filter((part) => part.source === source).reverse();
    return agent === "devin" ? own.flatMap((part) => part.content.items) : parsers[agent](own.flatMap((part) => part.content.lines));
  }));
}

const answersIn = (lines) => lines.flatMap((line) => [...line.matchAll(/"tool_use_id":"([^"]+)"/g)].map(([, id]) => id));

function withoutCutSteps(items, newer) {
  const answered = new Set(newer.flatMap((part) => part.answers));
  return items.filter((item) => item.kind !== "event" || !answered.has(item.id));
}

export function linesOf(bot) {
  return {
    async first() {
      const agents = (await agentsOf(bot)).filter((agent) => sourcesOf[agent]);
      const streams = await Promise.all(agents.map(async (agent) => ({ agent, sources: await sourcesOf[agent](bot), place: null, reached: unread })));
      return { birth: await birthOf(bot.folder), streams: streams.filter((stream) => stream.sources.length) };
    },
    isStart: ({ streams }) => !streams.length,
    async read(cursor, limit) {
      const stream = newestUnread(cursor.streams);
      const { agent, sources, place } = stream;
      const part = await readPart(agent, bot.folder, sources[0], place, limit);
      const others = cursor.streams.filter((other) => other !== stream);
      const read = streamAfter(stream, part, cursor.birth);
      return {
        ...part,
        agent,
        answers: answersIn(part.content.lines ?? []),
        source: sources[0],
        from: { ...cursor, streams: [...others, { ...stream, place: part.start }] },
        next: { ...cursor, streams: read ? [...others, read] : others },
      };
    },
    compose(parts, newer = []) {
      const { streams } = parts.at(-1).next;
      const isReached = (agent) => ({ time }) => streams.every((stream) => stream.agent === agent || stream.reached === unread || time >= stream.reached);
      return readTranscript(bot, 0, (agent) => {
        const own = parts.filter((part) => part.agent === agent);
        return withoutCutSteps(itemsOf(agent, own).filter(isReached(agent)), newer);
      });
    },
  };
}
