use strict;
use warnings;
use Fcntl qw(:flock);

my ($database, $folder, $day, $kept) = @ARGV;
my $unfinished = 'unfinished.db';
my $copy = "bots-$day.db";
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

sub cardsOf {
  my ($file) = @_;
  my $answer = eval { sqlite($file, 'select count(*) from tasks') } // '';
  return $answer =~ /\A(\d+)\n\z/ ? $1 : undef;
}

sub finish { my ($reason) = @_; print "done\n$reason"; exit 0 }

fail('The day is not valid') unless $day =~ /\A\d{4}-\d\d-\d\d\z/ && $kept =~ /\A[1-9]\d*\z/;
exit 0 unless -e $database;
umask 077;
mkdir $folder;
fail("Couldn't open $folder: $!") if -l $folder || !chdir $folder;
chmod 0700, '.';
open(my $lock, '>>', '.lock') or fail("Couldn't write in $folder: $!");
if (!flock($lock, LOCK_EX | LOCK_NB)) { print 'busy'; exit 0 }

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
  finish("$other has a date after today") if $other gt $copy;
  my $cards = cardsOf($other);
  finish("Couldn't read $other") unless defined $cards;
  finish("$other has $cards cards, and today bots.db has $copied[0]") if $copied[0] < $cards * $smallestShare;
}
unlink splice(@others, $kept - 1) if @others >= $kept;
print 'done';
