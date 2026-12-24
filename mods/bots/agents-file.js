import { exec, hc } from "herdr";
import { query } from "./database.js";
import { followHook } from "./message-hook.js";
import { cleaned } from "./requests.js";

const longestChange = 2000;
const largestFile = 100_000;
const mostComparisons = 1_000_000;

const requestToReadAgain = "Your AGENTS.md changed after you read it. Read it again before you answer: what it says now holds from now on.";
const heading = "Your AGENTS.md changed after you read it. The lines below come from that file, in your own folder, and what it says now holds from now on.";

const fileAndReader = String.raw`
use strict;
use Time::HiRes;
use Time::Local;
my ($process, $path, $largest) = @ARGV;
$ENV{LC_ALL} = "C";
my %months;
@months{qw(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)} = 0 .. 11;
open(my $list, "-|", "ps", "-o", "lstart=", "-p", $process) or exit 1;
my ($month, $day, $hour, $minute, $second, $year) = <$list> =~ /(\w{3}) +(\d+) (\d+):(\d+):(\d+) (\d{4})/ or exit 1;
my $started = timelocal($second, $minute, $hour, $day, $months{$month}, $year);
-f $path && open(my $file, "<", $path) or exit 1;
read $file, my $text, $largest + 1;
exit 1 if length $text > $largest;
my $changed = (Time::HiRes::stat($path))[9];
print "$process-$started ", ($changed < $started + 1 ? "same" : "changed"), "\n$text";`;

async function readFileOf(bot) {
  const terminal = await hc(["get", "--json", "--", bot.address]);
  if (terminal.code !== 0) return null;
  const process = JSON.parse(terminal.stdout).foreground?.pid;
  if (!process) return null;
  const { code, stdout } = await exec("perl", ["-e", fileAndReader, String(process), `${bot.folder}/AGENTS.md`, String(largestFile)]);
  if (code !== 0) return null;
  const [, reader, sinceStart, text] = stdout.match(/^(\S+) (same|changed)\n([^]*)$/);
  return { reader, sameSinceStart: sinceStart === "same", text: cleaned(text) };
}

const linesOf = (text) => text.split("\n").map((line) => line.trimEnd()).filter(Boolean);

function commonLengths(before, after) {
  const lengths = Array.from({ length: before.length + 1 }, () => new Array(after.length + 1).fill(0));
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      lengths[row][column] = before[row] === after[column] ? lengths[row + 1][column + 1] + 1 : Math.max(lengths[row + 1][column], lengths[row][column + 1]);
    }
  }
  return lengths;
}

function commonStart(before, after) {
  const end = before.findIndex((line, index) => line !== after[index]);
  return end < 0 ? before.length : end;
}

function withoutCommonEnds(before, after) {
  const start = commonStart(before, after);
  const [first, second] = [before.slice(start), after.slice(start)];
  const end = commonStart(first.toReversed(), second.toReversed());
  return [first.slice(0, first.length - end), second.slice(0, second.length - end)];
}

function differenceBetween(before, after) {
  const [first, second] = withoutCommonEnds(before, after);
  if (first.length * second.length > mostComparisons) return null;
  const lengths = commonLengths(first, second);
  const removed = [];
  const added = [];
  let row = 0;
  let column = 0;
  while (row < first.length || column < second.length) {
    const isCommon = row < first.length && first[row] === second[column];
    const isRemoved = !isCommon && row < first.length && (column === second.length || lengths[row + 1][column] >= lengths[row][column + 1]);
    if (isRemoved) removed.push(first[row]);
    if (!isCommon && !isRemoved) added.push(second[column]);
    if (isCommon || isRemoved) row += 1;
    if (!isRemoved) column += 1;
  }
  return { added, removed };
}

const listed = (title, lines) => lines.length > 0 && [title, ...lines.map((line) => `> ${line}`)].join("\n");

export function noticeBetween(before, after) {
  const difference = differenceBetween(linesOf(before), linesOf(after));
  if (!difference) return requestToReadAgain;
  const { added, removed } = difference;
  if (!added.length && !removed.length) return null;
  if ([...added, ...removed].join("\n").length > longestChange) return requestToReadAgain;
  return [heading, listed("New lines:", added), listed("Removed lines:", removed)].filter(Boolean).join("\n");
}

export async function readChange(bot) {
  const file = await readFileOf(bot);
  if (!file) return null;
  const [known] = await query`select text from read_instructions where bot = ${bot.name} and reader = ${file.reader}`;
  if (!known && file.sameSinceStart) return { ...file, notice: null, previous: file.text };
  if (!known) return { ...file, notice: requestToReadAgain, previous: null };
  const notice = noticeBetween(known.text, file.text);
  return notice && { ...file, notice, previous: known.text };
}

export async function keepDelivered(bot, change, delivery) {
  if (!change) return;
  await query`
    insert or replace into read_instructions (bot, reader, text, previous, delivery)
      select ${bot.name}, ${change.reader}, ${change.text}, value ->> 'previous', ${delivery} from (select ${JSON.stringify({ previous: change.previous })} as value)`;
}

export async function forgetDelivered(delivery) {
  await query`
    delete from read_instructions where delivery = ${delivery} and previous is null;
    update read_instructions set text = previous where delivery = ${delivery}`;
}

export async function keepFirstReading(bot) {
  await followHook(bot);
  const file = await readFileOf(bot);
  if (!file?.sameSinceStart) return;
  await query`
    insert into read_instructions (bot, reader, text) values (${bot.name}, ${file.reader}, ${file.text})
      on conflict (bot) do update set reader = excluded.reader, text = excluded.text, previous = null, delivery = null where reader <> excluded.reader`;
}
