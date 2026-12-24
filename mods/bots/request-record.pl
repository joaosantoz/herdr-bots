use strict;
use warnings;
use File::Path qw(make_path);
use Time::HiRes qw(time);

my $largest_request = 2_000_000;
my ($process, $directory) = @ARGV;
exit 0 unless $process && $directory;
alarm 1;
umask 077;
binmode STDIN;
read(STDIN, my $request, $largest_request + 1) or exit 0;
exit 0 if length $request > $largest_request;
make_path($directory);
my $name = sprintf "%s/%.0f-%d-%d", $directory, time * 1000, $process, $$;
open(my $file, ">:raw", "$name.tmp") or exit 0;
if (print($file $request) && close($file)) { rename "$name.tmp", "$name.json" }
else { unlink "$name.tmp" }
exit 0;
