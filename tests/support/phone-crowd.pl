use strict;
use warnings;
use IO::Select;
use IO::Socket;
use JSON::PP;
our $network;
my ($program, $given) = @ARGV;
require $program;
($network, my $peers) = @{ decode_json($given) }{qw(network peers)};

package Visitor {
  our @ISA = ('IO::Socket');
  my %address;
  sub from { my ($class, $socket, $peer) = @_; $address{ bless $socket, $class } = $peer; return $socket }
  sub peerhost { return $address{ $_[0] } }
}

package Listener {
  sub accept { return shift @{ $_[0] } }
}

my @pairs = map { [IO::Socket->socketpair(AF_UNIX, SOCK_STREAM, PF_UNSPEC)] } @$peers;
my $listener = bless [map { Visitor->from($pairs[$_][0], $peers->[$_]) } 0 .. $#pairs], 'Listener';
welcome($listener) for @pairs;
print encode_json([grep { IO::Select->new($pairs[$_][1])->can_read(0) } 0 .. $#pairs]);
