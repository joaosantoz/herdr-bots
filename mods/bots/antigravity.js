import { exec, home } from "herdr";

export const antigravityFolder = () => `${home()}/.gemini/antigravity-cli`;
export const antigravityConversations = () => `${antigravityFolder()}/brain`;

// The app has one line for each message that a person or a program sent, with its folder and its conversation. Subagents are not there.
export const conversationsOf = String.raw`
sub conversations_of {
  my ($root, @folders) = @_;
  my (%wanted, %last);
  for my $folder (@folders) {
    my $value = $folder =~ s/(["\\])/\\$1/gr;
    $wanted{$value} = $folder;
  }
  open(my $history, "<", "$root/history.jsonl") or return {};
  while (my $line = <$history>) {
    my ($value, $id) = $line =~ /"workspace":"((?:[^"\\]|\\.)*)","conversationId":"([0-9a-f-]+)"/ or next;
    $last{$wanted{$value}}{$id} = $. if exists $wanted{$value};
  }
  my %paths;
  for my $folder (keys %last) {
    my $lines = $last{$folder};
    $paths{$folder} = [grep { -e } map { "$root/brain/$_/.system_generated/logs/transcript_full.jsonl" } sort { $lines->{$b} <=> $lines->{$a} } keys %$lines];
  }
  return \%paths;
}
`;

const listed = `
use strict;
${conversationsOf}
my ($root, @folders) = @ARGV;
my $paths = conversations_of($root, @folders);
for my $folder (@folders) {
  print join("\\t", $folder, $_, -s $_), "\\n" for @{$paths->{$folder} // []};
}`;

export async function antigravityFiles(folders) {
  const result = await exec("perl", ["-e", listed, antigravityFolder(), ...folders]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout.split("\n").filter(Boolean).map((line) => {
    const [folder, path, size] = line.split("\t");
    return { folder, path, size: Number(size) };
  });
}

export const antigravitySessions = async (folder, most = Infinity) => (await antigravityFiles([folder])).slice(0, most).map(({ path }) => path);

export const conversationIn = (path) => path.split("/").at(-4);

export async function continueOptions(folder) {
  const [latest] = await antigravitySessions(folder, 1);
  return latest ? ["--conversation", conversationIn(latest)] : [];
}

function parsed(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

const request = /^<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>(?:\n<[A-Z_]+>|\s*$)/;
const times = /^Created At: .*\nCompleted At: .*\n/;
const fullTime = (time) => String(time ?? "").replace(/(:\d\d)Z$/, "$1.000Z");
const fileName = (path) => String(path ?? "").split("/").pop();

const titles = {
  run_command: ({ toolSummary }) => toolSummary || "Ran a command",
  read_file: ({ Path }) => `Read ${fileName(Path)}`,
  write_file: ({ Path }) => `Wrote ${fileName(Path)}`,
  edit_file: ({ Path }) => `Edited ${fileName(Path)}`,
  invoke_subagent: ({ Role }) => `Delegated a task: ${Role ?? "subagent"}`,
};

function toolBlock({ name, args }, id) {
  const input = args ?? {};
  const isCommand = name === "run_command";
  return { type: "tool_use", id, name, input: isCommand ? { ...input, command: input.CommandLine } : input, title: titles[name]?.(input) };
}

const user = (step, message, more = {}) => ({ type: "user", uuid: step.id, timestamp: step.time, message: { content: message }, ...more });

const notice = (step, text, more) => user(step, [{ type: "text", text }], { notice: true, problem: true, ...more });

function answerEntries(step, open) {
  const tools = (step.tool_calls ?? []).map((call, index) => toolBlock(call, `${step.id}-tool-${index}`));
  open.splice(0, open.length, ...tools.map(({ id }) => id));
  const text = step.content ? [{ type: "text", text: step.content }] : [];
  const isCanceled = step.status === "CANCELED";
  const answer = { type: "assistant", uuid: step.id, timestamp: step.time, message: { content: [...text, ...tools], stop_reason: tools.length || step.status === "RUNNING" ? "tool_use" : "end_turn" } };
  const ending = isCanceled ? [notice({ ...step, id: `${step.id}-end` }, "Interrupted before the end", { interrupted: true })] : [];
  const failure = step.status === "ERROR" ? [notice({ ...step, id: `${step.id}-end` }, step.error || "Antigravity stopped with an error")] : [];
  return [...(answer.message.content.length ? [answer] : []), ...ending, ...failure];
}

function resultEntries(step, open) {
  if (step.status === "RUNNING") return [];
  const id = open.shift();
  if (!id) return [];
  const failed = step.status === "ERROR" || step.status === "CANCELED" || (step.exit_code ?? 0) !== 0;
  return [user(step, [{ type: "tool_result", tool_use_id: id, is_error: failed, content: [{ type: "text", text: String(step.content ?? "").replace(times, "") }] }])];
}

const converters = {
  USER_INPUT(step, open) {
    open.length = 0;
    const text = String(step.content ?? "").match(request)?.[1] ?? String(step.content ?? "");
    return text.trim() === "/compact" ? [] : [user(step, text)];
  },
  PLANNER_RESPONSE: answerEntries,
  GENERIC: resultEntries,
  CHECKPOINT: (step) => [user(step, "", { isCompactSummary: true })],
  ERROR_MESSAGE: (step) => [notice(step, step.error || step.content || "Antigravity stopped with an error")],
};

export const antigravityKinds = Object.keys(converters).join("|");

// A step can be written again when it changes: the last line of each one is the one that counts.
export function antigravityEntries(lines) {
  const open = [];
  const steps = lines.map(parsed).filter((step) => step && Object.hasOwn(converters, step.type)).map((step) => ({ ...step, time: fullTime(step.created_at), id: `antigravity-${step.created_at}-${step.step_index}` }));
  return [...new Map(steps.map((step) => [step.id, step])).values()].flatMap((step) => converters[step.type](step, open));
}

export async function readAntigravityLines(paths, limit) {
  if (!paths.length) return [];
  const output = await exec("sh", ["-c", 'limit=$1; pattern=$2; shift 2; for path; do grep -aE "$pattern" "$path" | tail -n "$limit"; printf "\\f\\n"; done', "sh", String(limit), `"type":"(${antigravityKinds})"`, ...paths]);
  return output.stdout.split("\f\n").slice(0, -1).map((conversation) => conversation.split("\n").filter(Boolean));
}

const matching = String.raw`
use strict;
my ($limit, $hidden, $count, @rest) = @ARGV;
my @words = map { qr/$_/ } splice(@rest, 0, $count);
my @found;
for my $path (@rest) {
  open(my $file, "<", $path) or next;
  my ($folded, @hits) = (0);
  while (my $line = <$file>) {
    next unless $line =~ /"type":"(USER_INPUT|PLANNER_RESPONSE)"/;
    my $is_typed = $1 eq "USER_INPUT";
    my ($text) = $line =~ /"content":"((?:[^"\\]++|\\.)*+)"/ or next;
    if ($is_typed) {
      $text =~ s/^<USER_REQUEST>\\n//;
      $text =~ s/\\n<\/USER_REQUEST>.*//s;
      $folded = $text =~ /$hidden/;
      next if $text =~ /^<hc from=/;
    }
    next if $folded || grep { $text !~ $_ } @words;
    push @hits, "$path\t$line";
    shift @hits if @hits > $limit;
  }
  push @found, reverse @hits;
  last if @found >= $limit;
}
print splice(@found, 0, $limit);`;

export async function findAntigravityLines(folder, patterns, hidden, most) {
  const paths = await antigravitySessions(folder);
  if (!paths.length) return [];
  const result = await exec("perl", ["-e", matching, String(most), hidden, String(patterns.length), ...patterns, ...paths]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout.split("\n").filter(Boolean);
}

const stepIn = (id) => id.match(/^antigravity-([\dT:.Z-]+Z)-(\d+)/)?.slice(1) ?? null;

export async function antigravityPlace(folder, id) {
  const [time, step] = stepIn(id) ?? [];
  if (!time) return null;
  const paths = await antigravitySessions(folder);
  if (!paths.length) return null;
  const { stdout } = await exec("grep", ["-lE", `^\\{"step_index":${step},.*"created_at":"${time.replaceAll(".", "\\.")}"`, ...paths]);
  const [path] = stdout.split("\n").filter(Boolean);
  return path ? { agent: "antigravity", path, entry: `antigravity-${time}-${step}` } : null;
}

export async function linesNearStep(path, entry, around) {
  const [, step] = stepIn(entry);
  const near = 'NR == FNR { if (index($0, "{\\"step_index\\":" step ",") == 1) place = FNR; next } place && FNR >= place - around && FNR <= place + around';
  const result = await exec("awk", ["-v", `step=${step}`, "-v", `around=${around}`, near, path, path]);
  if (result.code !== 0) throw new Error(result.stderr.trim());
  return result.stdout.split("\n").filter(Boolean);
}
