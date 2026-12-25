#!/usr/bin/perl
use strict;
use warnings;
use Digest::SHA qw(sha256_hex);
use Encode qw(encode_utf8);
use Fcntl qw(:flock O_WRONLY O_CREAT O_EXCL);
use File::Basename qw(dirname);
use IO::Handle;
use IO::Select;
use IO::Socket::INET;
use JSON::PP;
use POSIX qw(setsid);
use Socket qw(inet_aton);
use Time::HiRes qw(time);

my $program = __FILE__;
my $pages = dirname($program);
our ($folder, $network);
my ($most_connections, $most_from_one, $longest_head, $longest_body, $longest_text) = (64, 8, 16_384, 65_536, 10_000);
my ($request_time, $silence, $session_days, $most_tries, $kept_copy) = (15, 15, 90, 5, 600);
my $private_address = qr/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
my $uuid = qr/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
my %files = (
  '/' => ['page.html', 'text/html; charset=utf-8'],
  '/page.js' => ['page.js', 'text/javascript; charset=utf-8'],
  '/mentions.js' => ['../mentions.js', 'text/javascript; charset=utf-8'],
  '/page.css' => ['page.css', 'text/css; charset=utf-8'],
  '/manifest.json' => ['manifest.json', 'application/manifest+json'],
  '/icon-180.png' => ['icon-180.png', 'image/png'],
  '/icon-512.png' => ['icon-512.png', 'image/png'],
);
my %reasons = (200 => 'OK', 204 => 'No Content', 400 => 'Bad Request', 401 => 'Unauthorized', 403 => 'Forbidden', 404 => 'Not Found', 405 => 'Method Not Allowed', 408 => 'Request Timeout', 409 => 'Conflict', 413 => 'Content Too Large', 500 => 'Internal Server Error');
my (%connections, %opened, $tries_of, $tries, $last_time, $wifi);
my ($readable, $writable) = (IO::Select->new, IO::Select->new);

sub contents {
  my $path = shift;
  open(my $file, '<:raw', $path) or return undef;
  local $/;
  return scalar <$file>;
}

sub json_in {
  my $text = shift;
  return undef unless defined $text;
  return eval { decode_json($text) };
}

sub write_new {
  my ($path, $text) = @_;
  my $draft = "$path.draft";
  unlink $draft;
  sysopen(my $file, $draft, O_WRONLY | O_CREAT | O_EXCL, 0600) or die "Can't write: $!\n";
  binmode $file;
  print {$file} $text or die "Can't write: $!\n";
  $file->flush && $file->sync or die "Can't write: $!\n";
  close $file or die "Can't write: $!\n";
  return $draft;
}

sub replace_file {
  my ($path, $text) = @_;
  rename write_new($path, $text), $path or die "Can't write: $!\n";
}

sub create_once {
  my ($path, $text) = @_;
  my $draft = write_new($path, $text);
  my $created = link $draft, $path;
  unlink $draft;
  die "Can't write: $!\n" unless $created || -e $path;
}

sub settings {
  my $settings = json_in(contents("$folder/config.json"));
  return ref $settings eq 'HASH' && $settings->{enabled} ? $settings : undef;
}

sub output_of {
  my @command = @_;
  open(my $output, '-|', @command) or return '';
  local $/;
  my $text = <$output> // '';
  close $output;
  $text =~ s/\s+\z//;
  return $text;
}

sub wifi_device {
  my ($device) = output_of('networksetup', '-listallhardwareports') =~ /^Hardware Port: Wi-Fi\nDevice: (\w+)$/m;
  return $device;
}

sub router_in {
  my ($entry, $device) = @_;
  my ($found) = $entry =~ / at ([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5}) on \Q$device\E /i or return undef;
  my $router = join ':', map { sprintf '%02x', hex } split /:/, $found;
  return $router eq '00:00:00:00:00:00' || $router eq 'ff:ff:ff:ff:ff:ff' ? undef : $router;
}

sub read_network {
  $wifi //= wifi_device() or return { problem => 'no_wifi' };
  my $address = output_of('ipconfig', 'getifaddr', $wifi);
  return { problem => 'no_wifi' } unless $address =~ /^\d+(?:\.\d+){3}$/;
  return { problem => 'public_address' } unless $address =~ $private_address;
  my $mask = output_of('ipconfig', 'getoption', $wifi, 'subnet_mask');
  my $gateway = output_of('ipconfig', 'getoption', $wifi, 'router');
  my $router = $gateway =~ /^\d+(?:\.\d+){3}$/ ? router_in(output_of('arp', '-n', '-i', $wifi, $gateway), $wifi) : undef;
  return { problem => 'unknown_network' } unless $router && $mask =~ /^255(?:\.\d+){3}$/;
  my $name = output_of('scutil', '--get', 'LocalHostName');
  return { address => $address, mask => $mask, router => $router, name => $name =~ /^[A-Za-z0-9-]+$/ ? lc "$name.local" : undef };
}

sub network_problem {
  my ($settings, $current) = @_;
  return $current->{problem} if $current->{problem};
  return $current->{router} eq ($settings->{router} // '') ? undef : 'other_network';
}

sub is_neighbor {
  my ($peer, $current) = @_;
  my ($first, $second, $mask) = map { unpack 'N', inet_aton($_) } $peer, $current->{address}, $current->{mask};
  return ($first & $mask) == ($second & $mask);
}

sub milliseconds {
  my $now = int(time * 1000);
  $now = $last_time + 1 if defined $last_time && $now <= $last_time;
  return $last_time = $now;
}

sub answer {
  my ($status, $type, $body, @more) = @_;
  $body = '' unless defined $body;
  return join("\r\n", "HTTP/1.1 $status $reasons{$status}", 'Connection: close', 'Content-Length: ' . length $body, ($type ? "Content-Type: $type" : ()),
    'Cache-Control: no-store', 'X-Content-Type-Options: nosniff', 'X-Frame-Options: DENY', 'Referrer-Policy: no-referrer', 'Cross-Origin-Resource-Policy: same-origin',
    "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    @more, '', '') . $body;
}

sub answer_json {
  my ($status, $value, @more) = @_;
  return answer($status, 'application/json', encode_json($value), @more);
}

sub refuse {
  my ($status, $problem) = @_;
  return answer_json($status, { problem => $problem });
}

sub read_request {
  my $head = shift;
  my ($first, @lines) = split /\r\n/, $head;
  return undef if grep { /[\x00-\x08\x0a-\x1f\x7f]/ } $first // '', @lines;
  my ($method, $target) = ($first // '') =~ m{^(GET|POST|HEAD|PUT|DELETE|OPTIONS|PATCH) (/[!-~]*) HTTP/1\.[01]$} or return undef;
  my %headers;
  for my $line (@lines) {
    my ($name, $value) = $line =~ /\A([!#\$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*+(.*[^ \t])?/ or return undef;
    push @{ $headers{lc $name} }, $value // '';
  }
  my ($path, $query) = split /\?/, $target, 2;
  return { method => $method, path => $path, query => $query // '', headers => \%headers };
}

sub only {
  my ($request, $name) = @_;
  my $values = $request->{headers}{$name} or return '';
  return @$values == 1 ? $values->[0] : '';
}

sub is_for_page {
  my ($request, $settings) = @_;
  my $host = lc only($request, 'host');
  return scalar grep { $host eq "$_:$settings->{port}" } grep { defined } $network->{address}, $network->{name};
}

sub comes_from_page {
  my $request = shift;
  my $site = only($request, 'sec-fetch-site');
  return 0 if $request->{headers}{'sec-fetch-site'} && $site ne 'same-origin';
  return 1 unless $request->{method} eq 'POST' || $request->{headers}{origin};
  return lc(only($request, 'origin')) eq 'http://' . lc only($request, 'host');
}

sub paired_phone {
  my $request = shift;
  my ($id, $secret) = join('; ', @{ $request->{headers}{cookie} // [] }) =~ /(?:^|; )bots_phone=([0-9a-f]{16})\.([0-9a-f]{64})(?:;|$)/ or return undef;
  my $phone = json_in(contents("$folder/phones/$id.json"));
  return undef unless ref $phone eq 'HASH' && ($phone->{hash} // '') eq sha256_hex($secret) && time * 1000 < ($phone->{expires} // 0);
  return $id;
}

sub random_hex {
  my $size = shift;
  open(my $source, '<:raw', '/dev/urandom') or die "No random numbers: $!\n";
  read($source, my $bytes, $size) == $size or die "No random numbers\n";
  return unpack 'H*', $bytes;
}

sub phone_name {
  my ($name) = (only(shift, 'user-agent')) =~ /(iPhone|iPad|Android)/;
  return $name // 'Browser';
}

sub pair {
  my ($request, $body) = @_;
  my $path = "$folder/pairing.json";
  my $pairing = json_in(contents($path));
  return refuse(403, 'no_code') unless ref $pairing eq 'HASH' && time * 1000 < ($pairing->{expires} // 0);
  my $code = ref $body->{code} ? '' : uc($body->{code} // '');
  $code =~ s/[^A-Z0-9]//g;
  ($tries_of, $tries) = ($pairing->{hash}, 0) unless ($tries_of // '') eq $pairing->{hash};
  if (sha256_hex($pairing->{salt} . $code) ne $pairing->{hash}) {
    $tries += 1;
    unlink $path if $tries >= $most_tries;
    return refuse(403, $tries >= $most_tries ? 'no_code' : 'wrong_code');
  }
  return refuse(403, 'no_code') unless unlink $path;
  my ($id, $secret, $now) = (random_hex(8), random_hex(32), int(time * 1000));
  my $age = $session_days * 86_400;
  create_once("$folder/phones/$id.json", encode_json({ id => $id, name => phone_name($request), hash => sha256_hex($secret), paired => $now, expires => $now + $age * 1000 }));
  return answer_json(200, { paired => JSON::PP::true }, "Set-Cookie: bots_phone=$id.$secret; Max-Age=$age; Path=/; HttpOnly; SameSite=Strict");
}

sub is_stopped {
  my $alive = contents("$folder/alive.json");
  return !defined $alive || $alive !~ /^\d+$/ || abs(time * 1000 - $alive) > $silence * 1000;
}

sub find_in {
  my ($list, $name) = @_;
  return undef if !defined $name || ref $name;
  my $state = json_in(contents("$folder/state.json"));
  my ($found) = grep { $_->{name} eq $name } @{ ref $state eq 'HASH' ? $state->{$list} // [] : [] };
  return $found;
}

sub is_viewable {
  my $key = shift;
  return 1 if $key eq 'board:' || $key =~ /\Acard:[1-9][0-9]{0,14}\z/;
  my ($kind, $name) = $key =~ /\A(bot|room):(.+)\z/s or return 0;
  return defined find_in("${kind}s", $name);
}

sub was_received {
  my $id = shift;
  return -e "$folder/messages/$id.json" || -e "$folder/done/$id";
}

sub remember_opened {
  my $name = shift;
  my $now = int(time * 1000);
  return if $now - ($opened{$name} // 0) < 3000;
  $opened{$name} = $now;
  replace_file("$folder/open.json", encode_json(\%opened));
}

sub parameters {
  my $query = shift;
  my %found;
  for my $pair (split /&/, $query) {
    my ($name, $value) = split /=/, $pair, 2;
    ($value //= '') =~ s/%([0-9A-Fa-f]{2})/chr hex $1/ge;
    $found{$name} = eval { Encode::decode('UTF-8', $value, Encode::FB_CROAK) } // '';
  }
  return %found;
}

sub show_state {
  my %asked = parameters(shift->{query});
  my $key = $asked{open} // '';
  my $is_open = is_viewable($key);
  remember_opened($key) if $is_open;
  my $view = $is_open && contents("$folder/conversations/" . sha256_hex(encode_utf8($key)) . '.json');
  my @done = grep { /\A$uuid\z/ && -e "$folder/done/$_" } split /,/, $asked{pending} // '';
  my $body = sprintf '{"stopped":%s,"state":%s,"view":%s,"done":%s}', is_stopped() ? 'true' : 'false', contents("$folder/state.json") || 'null', $view || 'null', encode_json(\@done);
  my $version = sha256_hex($body);
  return answer(204) if ($asked{version} // '') eq $version;
  return answer(200, 'application/json', $body, "X-Version: $version");
}

# The app refuses the same texts before it sends, in phone-text.js.
sub problem_in {
  my ($text, $kind) = @_;
  my $unseen = qr/[\s\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}]*/;
  return 'keys' if $text =~ /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
  return undef if $kind eq 'room' || $text =~ /\A\/(?:clear|compact(?: .*)?)\z/s;
  return 'closes' if $text =~ /\A$unseen(?:exit|quit|:q!?|:wq!?)$unseen\z/i;
  return $text =~ /\A$unseen[!\/\x{ff01}\x{fe57}\x{ff0f}]/ ? 'command' : undef;
}

sub receive_message {
  my $body = shift;
  my ($id, $text, $replaces, $bot, $room) = @$body{qw(id text replaces bot room)};
  return refuse(400, 'invalid') if grep { ref } $id, $text, $replaces, $bot, $room;
  return refuse(400, 'invalid') unless defined $bot xor defined $room;
  return refuse(400, 'invalid') unless ($id // '') =~ /\A$uuid\z/ && ($text // '') =~ /\S/ && (!defined $replaces || $replaces =~ /\A$uuid\z/);
  return answer_json(200, { received => JSON::PP::true }) if was_received($id);
  return refuse(413, 'too_long') if length $text > $longest_text;
  my ($kind, $name) = defined $room ? ('room', $room) : ('bot', $bot);
  my $problem = problem_in($text, $kind);
  return refuse(400, $problem) if $problem;
  my $target = find_in("${kind}s", $name) or return refuse(409, "no_$kind");
  return refuse(409, 'stopped') if is_stopped();
  return refuse(409, 'cannot_write') unless $target->{can_write};
  create_once("$folder/messages/$id.json", encode_json({ id => $id, $kind => $target->{name}, text => "$text", time => milliseconds(), state => 'waiting', ($replaces ? (replaces => $replaces) : ()) }));
  return answer_json(200, { received => JSON::PP::true });
}

sub receive_answer {
  my $body = shift;
  my ($id, $bot, $question, $option, $text) = @$body{qw(id bot question option text)};
  return refuse(400, 'invalid') if grep { ref } $id, $bot, $question, $option, $text;
  return refuse(400, 'invalid') unless ($id // '') =~ /\A$uuid\z/ && ($question // '') =~ /\A[0-9a-f]{64}\z/ && ($option // '') =~ /\A[0-9]{1,2}\z/ && (!defined $text || $text =~ /\S/);
  return refuse(413, 'too_long') if length($text // '') > $longest_text;
  my $problem = problem_in($text // '', 'bot');
  return refuse(400, $problem) if $problem;
  my $target = find_in('bots', $bot) or return refuse(409, 'no_bot');
  return refuse(409, 'stopped') if is_stopped();
  return refuse(409, 'changed') unless $target->{status} eq 'blocked';
  create_once("$folder/answers/$id.json", encode_json({ id => $id, bot => $target->{name}, question => $question, option => $option + 0, time => milliseconds(), state => 'waiting', (defined $text ? (text => "$text") : ()) }));
  return answer_json(200, { received => JSON::PP::true });
}

sub remove_message {
  my $id = shift->{id};
  return refuse(400, 'invalid') unless defined $id && !ref $id && $id =~ /\A$uuid\z/;
  my $path = "$folder/messages/$id.json";
  my $message = json_in(contents($path)) or return answer_json(200, { removed => JSON::PP::true });
  return refuse(409, 'in_use') unless ($message->{state} // '') =~ /^(?:failed|unsent)$/;
  replace_file("$folder/done/$id", '');
  unlink $path;
  return answer_json(200, { removed => JSON::PP::true });
}

sub respond {
  my ($request, $body) = @_;
  my $settings = settings() or return refuse(403, 'off');
  return refuse(403, 'not_allowed') unless is_for_page($request, $settings);
  my ($method, $path) = @$request{qw(method path)};
  return refuse(405, 'invalid') unless $method eq 'GET' || $method eq 'POST';
  if ($method eq 'GET' && $files{$path}) {
    my ($name, $type) = @{ $files{$path} };
    my $page = contents("$pages/$name");
    return defined $page ? answer(200, $type, $page) : refuse(500, 'failed');
  }
  return refuse(403, 'not_allowed') unless comes_from_page($request);
  my $sent = $method eq 'POST' ? json_in($body) : {};
  return refuse(400, 'invalid') unless ref $sent eq 'HASH' && ($method eq 'GET' || only($request, 'content-type') =~ m{^application/json(?:;|$)});
  return pair($request, $sent) if "$method $path" eq 'POST /api/pair';
  return refuse(401, 'not_paired') unless paired_phone($request);
  return show_state($request) if "$method $path" eq 'GET /api/state';
  return receive_message($sent) if "$method $path" eq 'POST /api/messages';
  return receive_answer($sent) if "$method $path" eq 'POST /api/answers';
  return remove_message($sent) if "$method $path" eq 'POST /api/messages/remove';
  return refuse(404, 'not_found');
}

sub advance {
  my $connection = shift;
  my $end = index $connection->{input}, "\r\n\r\n";
  return refuse(413, 'too_long') if ($end < 0 ? length $connection->{input} : $end) > $longest_head;
  return undef if $end < 0;
  my $request = $connection->{request} //= read_request(substr $connection->{input}, 0, $end) or return refuse(400, 'invalid');
  return refuse(400, 'invalid') if $request->{headers}{'transfer-encoding'};
  my $size = $request->{headers}{'content-length'} ? only($request, 'content-length') : 0;
  return refuse(400, 'invalid') unless $size =~ /^\d{1,9}$/;
  return refuse(413, 'too_long') if $size > $longest_body;
  return undef if length($connection->{input}) - $end - 4 < $size;
  my $response = eval { respond($request, substr $connection->{input}, $end + 4, $size) };
  return $response // refuse(500, 'failed');
}

sub finish {
  my $socket = shift;
  $readable->remove($socket);
  $writable->remove($socket);
  delete $connections{$socket};
  close $socket;
}

sub prepare {
  my ($socket, $response) = @_;
  $connections{$socket}{output} = $response;
  $readable->remove($socket);
  $writable->add($socket);
}

sub receive {
  my $socket = shift;
  my $connection = $connections{$socket} or return;
  my $size = sysread $socket, $connection->{input}, 65_536, length $connection->{input};
  return if !defined $size && $!{EAGAIN};
  return finish($socket) unless $size;
  my $response = advance($connection);
  prepare($socket, $response) if defined $response;
}

sub deliver {
  my $socket = shift;
  my $connection = $connections{$socket} or return;
  my $size = syswrite $socket, $connection->{output};
  return if !defined $size && $!{EAGAIN};
  return finish($socket) unless defined $size;
  substr($connection->{output}, 0, $size) = '';
  finish($socket) unless length $connection->{output};
}

sub oldest_incomplete {
  my ($oldest) = sort { $a->{limit} <=> $b->{limit} } grep { !defined $_->{output} } @_;
  return $oldest;
}

sub welcome {
  my $listener = shift;
  my $accepted = $listener->accept or return;
  my $peer = $accepted->peerhost // return close $accepted;
  my $from_same = grep { $_->{peer} eq $peer } values %connections;
  return close $accepted if $from_same >= $most_from_one || !is_neighbor($peer, $network);
  if (keys %connections >= $most_connections) {
    my $oldest = oldest_incomplete(values %connections) or return close $accepted;
    finish($oldest->{socket});
  }
  $accepted->blocking(0);
  $connections{$accepted} = { socket => $accepted, peer => $peer, input => '', limit => time + $request_time };
  $readable->add($accepted);
}

sub forget_old {
  my $now = time * 1000;
  delete @opened{ grep { $now - $opened{$_} > $kept_copy * 1000 } keys %opened };
  my %kept = map { (sha256_hex(encode_utf8($_)) . '.json' => 1) } keys %opened;
  unlink grep { !$kept{ (split m{/})[-1] } } glob_in("$folder/conversations");
  unlink grep { -M $_ > $session_days } glob_in("$folder/done");
}

sub glob_in {
  my $path = shift;
  opendir(my $entries, $path) or return ();
  return map { "$path/$_" } grep { !/^\./ } readdir $entries;
}

sub open_port {
  my $settings = shift;
  my $listener = IO::Socket::INET->new(LocalAddr => $network->{address}, LocalPort => $settings->{port}, Proto => 'tcp', Listen => 32, ReuseAddr => 1, Blocking => 0);
  return ($listener, $listener ? undef : 'port_in_use');
}

sub start_alone {
  exit 0 if fork // die "Can't start: $!\n";
  setsid();
  open STDIN, '<', '/dev/null';
  open STDOUT, '>', '/dev/null';
  open STDERR, '>', '/dev/null';
}

sub serve {
  umask 077;
  $SIG{PIPE} = $SIG{HUP} = 'IGNORE';
  start_alone() unless $ENV{BOTS_PHONE_STARTED};
  $ENV{BOTS_PHONE_STARTED} = 1;
  open(my $lock, '>>', "$folder/server.lock") or exit 1;
  flock($lock, LOCK_EX | LOCK_NB) or exit 0;
  -d "$folder/$_" || mkdir "$folder/$_" for qw(conversations messages answers phones done);
  my $own_age = (stat $program)[9];
  my ($listener, $shown, $listening, $network_read, $cleaned) = (undef, '', '', 0, 0);
  my $checked = 0;
  while (1) {
    my ($to_read, $to_write) = IO::Select->select($readable, $writable, undef, 1);
    my $settings = settings() or exit 0;
    my $asked = $listener && grep { $_ == $listener } @{ $to_read // [] };
    if (time - $network_read > ($asked ? 1 : 5)) {
      $network_read = time;
      $network = read_network();
      my $problem = network_problem($settings, $network);
      my $wanted = $problem ? '' : "$network->{address}:$settings->{port}";
      if ($listener && $wanted ne $listening) {
        $readable->remove($listener);
        close $listener;
        $listener = undef;
        finish($_->{socket}) for values %connections;
      }
      ($listener, $problem) = open_port($settings) if $wanted && !$listener;
      $readable->add($listener) if $listener && !$readable->exists($listener);
      $listening = $listener ? $wanted : '';
      my $report = JSON::PP->new->canonical->encode({ open => $listener ? JSON::PP::true : JSON::PP::false, problem => $problem, address => $network->{address}, name => $network->{name}, port => $settings->{port} });
      replace_file("$folder/server.json", $report) if $report ne $shown;
      $shown = $report;
    }
    for my $socket (@{ $to_read // [] }) {
      welcome($listener) if $listener && $socket == $listener;
      receive($socket);
    }
    deliver($_) for @{ $to_write // [] };
    next if time - $checked < 1;
    $checked = time;
    finish($_->{socket}) for grep { $checked > $_->{limit} } values %connections;
    if ($checked - $cleaned > 60) {
      $cleaned = $checked;
      forget_old();
    }
    my $age = (stat $program)[9] // $own_age;
    exec $^X, $program, $folder if $age != $own_age && time - $age > 2;
  }
}

sub main {
  $ENV{PATH} = join ':', grep { length } $ENV{PATH}, qw(/usr/bin /bin /usr/sbin /sbin);
  if (($ARGV[0] // '') eq '--network') {
    print encode_json(read_network());
    exit 0;
  }
  $folder = $ARGV[0] // exit 1;
  serve();
}

main() unless caller;
1;
