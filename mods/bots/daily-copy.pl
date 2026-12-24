use strict;
use warnings;
use Fcntl qw(:flock);

my ($database, $folder, $day, $kept) = @ARGV;
my $unfinished = 'unfinished.db';
my $copy = "bots-$day.db";
my $toldFile = '.told';
my $smallestShare = 0.8;
my @kinds = ('cards', 'messages', 'bots');
my $counts = 'select (select count(*) from tasks), (select count(*) from room_messages) + (select count(*) from bot_messages), (select count(*) from bots)';

sub fail { my ($reason) = @_; $reason =~ s/\s+\z//; print STDERR "$reason\n"; exit 1 }

sub sqlite {
  my @arguments = @_;
  my $process = open(my $output, '-|') // fail("Couldn't start sqlite3: $!");
  if (!$process) {
    open(STDERR, '>&', \*STDOUT);
    open(STDIN, '<', '/dev/null');
    exec('sqlite3', '-batch', '-init', '/dev/null', '-readonly', @arguments) or print "Couldn't start sqlite3: $!";
    exit 1;
  }
  my $text = do { local $/; <$output> } // '';
  close($output);
  die($text =~ /\S/ ? $text : "sqlite3 stopped before the end\n") if $?;
  return $text;
}

sub readFrom {
  my @arguments = @_;
  my $text = eval { sqlite(@arguments) };
  fail($@) unless defined $text;
  return $text;
}

sub counted {
  my ($answer) = @_;
  my @numbers = $answer =~ /\A(\d+)\|(\d+)\|(\d+)\n\z/ or fail("Couldn't count what is in the database: $answer");
  return @numbers;
}

sub countsOf {
  my ($file) = @_;
  my $answer = eval { sqlite($file, $counts) } // '';
  return $answer =~ /\A(\d+)\|(\d+)\|(\d+)\n\z/;
}

sub finish {
  my ($reason, $problem) = @_;
  my $told = '';
  if (open(my $file, '<', $toldFile)) { $told = <$file> // ''; close($file) }
  if ($told eq $problem) { print 'done'; exit 0 }
  if (open(my $file, '>', $toldFile)) { print $file $problem; close($file) }
  print "done\n$reason";
  exit 0;
}

fail('The day is not valid') unless $day =~ /\A\d{4}-\d\d-\d\d\z/ && $kept =~ /\A[1-9]\d*\z/;
exit 0 unless -e $database;
umask 077;
mkdir $folder;
fail("Couldn't open $folder: $!") if -l $folder || !chdir $folder;
chmod 0700, '.';
open(my $lock, '>>', '.lock') or fail("Couldn't write in $folder: $!");
if (!flock($lock, LOCK_EX | LOCK_NB)) { print 'busy'; exit 0 }

fail("$folder/$copy is in the way of the copy of today") if -l $copy || (-e $copy && !-f $copy);
if (-e $copy) { print 'done'; exit 0 }

unlink $unfinished, "$unfinished-journal";
fail("Couldn't write in $folder: $!") if -e $unfinished;
my @before = counted(readFrom($database, '.timeout 5000', $counts));
readFrom($database, '.timeout 5000', ".backup $unfinished");
my $check = readFrom($unfinished, 'pragma integrity_check');
fail("The copy is damaged: $check") unless $check eq "ok\n";
my @copied = counted(readFrom($unfinished, $counts));
foreach my $kind (0 .. $#kinds) {
  fail("The copy has $copied[$kind] $kinds[$kind], and bots.db had $before[$kind]") if $copied[$kind] < $before[$kind];
}
chmod(0600, $unfinished) && rename($unfinished, $copy) or fail("Couldn't save the copy: $!");

opendir(my $list, '.') or fail("Couldn't read $folder: $!");
my @others = sort { $b cmp $a } grep { /\Abots-\d{4}-\d\d-\d\d\.db\z/ && $_ ne $copy && -f $_ && !-l $_ } readdir($list);
foreach my $other (@others) {
  finish("$other has a date after today", "$other date") if $other gt $copy;
  my @numbers = countsOf($other) or finish("Couldn't read $other", "$other unreadable");
  my @fallen = grep { $copied[$_] < $numbers[$_] * $smallestShare } 0 .. $#kinds;
  next unless @fallen;
  my $drops = join(', ', map { "$kinds[$_] from $numbers[$_] to $copied[$_]" } @fallen);
  finish("bots.db has far less than $other: $drops. It can be on purpose, such as after you delete a large room", join(' ', $other, map { $kinds[$_] } @fallen));
}
unlink $toldFile;
unlink splice(@others, $kept - 1) if @others >= $kept;
print 'done';
