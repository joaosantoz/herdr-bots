import { appHome, exec, home, shared } from "herdr";

const script = "mods/bots/request-record.pl";
const longestRun = 2;

const listRecords = String.raw`
use strict;
my ($folder, $sessions) = @ARGV;
for my $path (glob("\Q$folder\E/*.json")) {
  my ($time, $process) = $path =~ m{/(\d+)-(\d+)-\d+\.json$} or next;
  my $session = "";
  if (kill(0, $process) && open(my $file, "<", "$sessions/$process.json")) { local $/; ($session) = <$file> =~ /"sessionId":"([^"]+)"/ }
  open(my $file, "<", $path) or next;
  local $/;
  my $request = <$file>;
  $request =~ tr/\r\n//d;
  print join("\t", $path, $time, $process, $session // "", $request), "\n";
}
unlink grep { time - (stat)[9] > 60 } glob("\Q$folder\E/*.tmp");`;

const removeOlder = String.raw`
use strict;
my $before = shift;
unlink grep { m{/(\d+)-\d+-\d+\.(?:json|tmp)$} && $1 < $before } map { glob("\Q$_\E/*") } @ARGV;`;

export const recordsFolder = (folder) => `${home()}/.herdr-bots/requests/${folder.replace(/[^a-zA-Z0-9]/g, "-")}`;

export const recordsAreOn = () => shared("bots.requestRecords") !== false;

const inShell = (text) => `'${text.replaceAll("'", "'\\''")}'`;

export const recordHook = (folder) => ({ type: "command", command: `perl ${inShell(`${appHome()}/${script}`)} "$PPID" ${inShell(recordsFolder(folder))} >/dev/null 2>&1 || exit 0`, timeout: longestRun });

function parsedRecord(line) {
  const [path, time, process, session, ...rest] = line.split("\t");
  const unreadable = { isUnreadable: true, process: Number(process) };
  try {
    const request = JSON.parse(rest.join("\t"));
    const isWhole = typeof request.tool_name === "string" && request.tool_input !== null && typeof request.tool_input === "object";
    return isWhole ? { path, time: Number(time), process: Number(process), isCurrent: session === request.session_id, id: `record:${path.split("/").at(-1)}`, name: request.tool_name, input: request.tool_input } : unreadable;
  } catch {
    return unreadable;
  }
}

export async function readRecords(folder) {
  const { stdout } = await exec("perl", ["-e", listRecords, recordsFolder(folder), `${home()}/.claude/sessions`]);
  return stdout.split("\n").filter(Boolean).map(parsedRecord).filter(Boolean);
}

export async function removeRecords(paths) {
  if (paths.length) await exec("rm", ["-f", "--", ...paths]);
}

const removeOthers = String.raw`
use strict;
my ($root, $before, %kept) = (shift, shift);
@kept{@ARGV} = ();
unlink grep { m{/(\d+)-\d+-\d+\.(?:json|tmp)$} && $1 < $before } map { glob("\Q$_\E/*") } grep { !exists $kept{$_} } glob("\Q$root\E/*");`;

export const removeRecordsOfOthers = (folders, time) => exec("perl", ["-e", removeOthers, `${home()}/.herdr-bots/requests`, String(time), ...folders.map(recordsFolder)]);

export const removeRecordsBefore = (folders, time) => exec("perl", ["-e", removeOlder, String(time), ...folders.map(recordsFolder)]);
