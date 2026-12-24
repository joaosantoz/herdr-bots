use strict;
use warnings;
use Time::Local;

my ($longest_change, $largest_file, $most_comparisons) = (2000, 100_000, 150_000);
my $request_to_read_again = "Your AGENTS.md changed after you read it. Read it again before you answer: what it says now holds from now on.";
my $heading = "Your AGENTS.md changed after you read it. The lines below come from that file, in your own folder, and what it says now holds from now on.";
my $already_told = qr/"prompt":"(?:\\n)*(?:<pasted_content[^<>]*>\\n)?\[(?:task #|room )(?:(?!(?<!\\)").)*?\\n\\nYour AGENTS\.md changed after you read it\. /s;

alarm 1;
$ENV{LC_ALL} = "C";
my ($process, $folder) = @ARGV;
my ($root, $bot) = $folder =~ m{^(.+)/([^/]+)$} or exit 0;

sub output_of {
  open(my $program, "-|", @_) or exit 0;
  local $/;
  my $output = <$program>;
  close $program or exit 0;
  return $output // "";
}

sub query {
  my ($statement, @options) = @_;
  my $child = open(my $answer, "-|") // exit 0;
  if (!$child) {
    open(my $database, "|-", "sqlite3", "-batch", "-bail", "-init", "/dev/null", "-cmd", ".timeout 200", @options, "$root/bots.db") or exit 1;
    print $database $statement;
    close $database;
    exit($? ? 1 : 0);
  }
  local $/;
  my $output = <$answer> // "";
  close $answer or exit 0;
  return $output =~ s/\n\z//r;
}

sub quoted { return "cast(x'" . unpack("H*", shift) . "' as text)" }

sub encoded {
  my $text = shift;
  utf8::encode($text);
  return $text;
}

sub started_at {
  my %months;
  @months{qw(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)} = 0 .. 11;
  my ($month, $day, $hour, $minute, $second, $year) = output_of("ps", "-o", "lstart=", "-p", $process) =~ /(\w{3}) +(\d+) (\d+):(\d+):(\d+) (\d{4})/ or exit 0;
  return timelocal($second, $minute, $hour, $day, $months{$month}, $year);
}

sub is_the_bot {
  my $terminal = $ENV{HC_TERMINAL_ID} // "";
  return 0 unless $terminal =~ /^[\w-]+$/;
  my $state = quoted(output_of("hc", "get", "--json", "--", $terminal));
  return query("select $state ->> '\$.foreground.pid' = $process and $state ->> '\$.name' = " . quoted($bot) . " and $state ->> '\$.cwd' = " . quoted($folder), "-readonly") eq "1";
}

sub cleaned {
  my $text = shift;
  $text =~ s/\r\n?/\n/g;
  $text =~ s/[\x{00}-\x{08}\x{0b}-\x{1f}\x{7f}-\x{9f}]//g;
  $text =~ s/^[\s\x{feff}]+|[\s\x{feff}]+\z//g;
  return $text;
}

sub lines_of {
  return grep { length } map { s/[\s\x{feff}]+\z//r } split /\n/, shift;
}

sub without_common_ends {
  my ($before, $after) = @_;
  for my $end (0, -1) {
    while (@$before && @$after && $before->[$end] eq $after->[$end]) {
      splice @$_, $end, 1 for $before, $after;
    }
  }
}

sub difference_between {
  my ($before, $after) = @_;
  my @lengths = ([(0) x (@$after + 1)]);
  for my $line (reverse @$before) {
    my $below = $lengths[0];
    my @row = (0) x (@$after + 1);
    for my $column (reverse 0 .. $#$after) {
      $row[$column] = $line eq $after->[$column] ? $below->[$column + 1] + 1 : $below->[$column] > $row[$column + 1] ? $below->[$column] : $row[$column + 1];
    }
    unshift @lengths, \@row;
  }
  my ($row, $column, @added, @removed) = (0, 0);
  while ($row < @$before || $column < @$after) {
    if ($row < @$before && $column < @$after && $before->[$row] eq $after->[$column]) {
      $row++;
      $column++;
      next;
    }
    if ($row < @$before && ($column == @$after || $lengths[$row + 1][$column] >= $lengths[$row][$column + 1])) {
      push @removed, $before->[$row++];
      next;
    }
    push @added, $after->[$column++];
  }
  return (\@added, \@removed);
}

sub listed {
  my ($title, $lines) = @_;
  return @$lines ? join("\n", $title, map { "> $_" } @$lines) : ();
}

sub notice_between {
  my @before = lines_of(shift);
  my @after = lines_of(shift);
  without_common_ends(\@before, \@after);
  return $request_to_read_again if @before * @after > $most_comparisons;
  my ($added, $removed) = difference_between(\@before, \@after);
  return "" unless @$added || @$removed;
  my $changed = join "\n", @$added, @$removed;
  return $request_to_read_again if length($changed) + ($changed =~ tr/\x{10000}-\x{10ffff}//) > $longest_change;
  return join "\n", $heading, listed("New lines:", $added), listed("Removed lines:", $removed);
}

sub was_answered {
  my $path = shift;
  open(my $conversation, "<", $path) or return 1;
  my ($position, $rest, $answered) = (-s $conversation, "", 0);
  while ($position > 0) {
    my $size = $position < 1_048_576 ? $position : 1_048_576;
    $position -= $size;
    seek $conversation, $position, 0;
    read($conversation, my $block, $size);
    my @lines = split /\n/, $block . $rest, -1;
    $rest = $position > 0 ? shift @lines : "";
    for my $line (reverse @lines) {
      return $answered if index($line, '"type":"hook_success"') >= 0 && index($line, "Your AGENTS.md changed after you read it.") >= 0;
      $answered = 1 if index($line, '"type":"assistant"') >= 0 && index($line, '"isSidechain":true') < 0;
    }
  }
  return 0;
}

sub give_back {
  my ($input, $reader, $name) = @_;
  my ($session) = $input =~ /"session_id":"([\w-]+)"/ or exit 0;
  my ($conversation) = $input =~ m{"transcript_path":"([^"\\]+)"} or exit 0;
  my $given = "bot = $name and reader = '$reader' and delivery = 'message $session'";
  exit 0 unless query("select 1 from read_instructions where $given", "-readonly") eq "1";
  my $text = was_answered($conversation) ? "text" : "previous";
  query("update read_instructions set text = $text, previous = null, delivery = null where $given");
  exit 0;
}

exit 0 unless $process =~ /^\d+$/;
my $input = do { local $/; <STDIN> } // "";
my $name = quoted($bot);
my $started = started_at();
my $reader = "$process-$started";
give_back($input, $reader, $name) if $input =~ /"hook_event_name":"Interrupt"/;
exit 0 if $input =~ $already_told;

open(my $file, "<", "$folder/AGENTS.md") or exit 0;
read $file, my $text, $largest_file + 1;
my $modified = (stat $file)[9];
exit 0 if length $text > $largest_file || !utf8::decode($text);
$text = cleaned($text);

my $now = quoted(encoded($text));
my ($known, $before) = split /\|/, query("select reader, hex(text) from read_instructions where bot = $name", "-readonly"), 2;
my $is_known = ($known // "") eq $reader;
$before = pack "H*", $before // "";
exit 0 if $is_known && $before eq encoded($text);
exit 0 unless $is_known || is_the_bot();

my $is_new = !$is_known && $modified < $started + 1;
my $old = $before;
utf8::decode($old);
my $notice = $is_new ? "" : $is_known ? notice_between($old, $text) : $request_to_read_again;
my ($session) = $input =~ /"session_id":"([\w-]+)"/;
my $delivery = $notice && $is_known && $session ? "'message $session'" : "null";

alarm 0;
my $claimed = $is_known
  ? query("update read_instructions set text = $now, previous = text, delivery = $delivery where bot = $name and reader = '$reader' and text = " . quoted($before) . " returning 1")
  : query("insert into read_instructions (bot, reader, text) values ($name, '$reader', $now)
      on conflict (bot) do update set reader = excluded.reader, text = excluded.text, previous = null, delivery = null where reader <> excluded.reader returning 1");
print encoded($notice) if $claimed eq "1";
