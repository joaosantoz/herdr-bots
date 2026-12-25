import { image, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec } from "herdr";
import { theme } from "./drawing.js";
import { openFile } from "./file-links.js";
import { imagePathsIn } from "./image-text.js";
import { filePathsIn, typedPathsIn } from "./labels.js";

const folder = "bots-images";
const isImage = (path) => /\.(?:png|jpe?g)$/i.test(path);
const mayHaveImages = (text) => /\.(?:png|jpe?g)/i.test(text);
const mostInMessage = 6;
const mostAtOnce = 60;
const widest = 480;
const tallest = 360;

const linkScript = String.raw`
use strict;
use Cwd qw(realpath);
use Digest::MD5 qw(md5_hex);
my $folder = shift;
mkdir $folder;
unlink grep { m{/[0-9a-f]{32}\.(?:png|jpg)$} && -l $_ && time - (lstat)[9] > 30 * 86400 } glob("\Q$folder\E/*");
sub turn_of {
  my $data = shift;
  return 0 unless $data =~ s/^Exif\0\0(?=II|MM)// && length $data >= 8;
  my ($short, $long) = $data =~ /^II/ ? ("v", "V") : ("n", "N");
  my $start = unpack("x4 $long", $data);
  return 0 if $start + 2 > length $data;
  for my $entry (0 .. unpack($short, substr($data, $start, 2)) - 1) {
    my $place = $start + 2 + $entry * 12;
    return 0 if $place + 12 > length $data;
    return unpack($short, substr($data, $place + 8, 2)) if unpack($short, substr($data, $place, 2)) == 0x112;
  }
  return 0;
}
sub kind_and_size {
  my $head = shift;
  return ("png", unpack("x16 N N", $head)) if $head =~ /^\x89PNG\r\n\x1a\n/ && length $head >= 24;
  return unless $head =~ /^\xff\xd8/;
  my ($at, $is_turned) = (2, 0);
  while ($at + 9 <= length $head) {
    my ($sign, $marker, $length) = unpack("C C n", substr($head, $at, 4));
    return unless $sign == 0xff;
    my ($height, $width) = unpack("n n", substr($head, $at + 5, 4));
    $is_turned = 1 if $marker == 0xe1 && turn_of(substr($head, $at + 4, $length)) >= 5;
    return ("jpg", $is_turned ? ($height, $width) : ($width, $height)) if $marker >= 0xc0 && $marker <= 0xcf && $marker != 0xc4 && $marker != 0xc8 && $marker != 0xcc;
    $at += $marker == 0xff ? 1 : 2 + $length;
  }
  return;
}
for my $index (0 .. $#ARGV) {
  my $file = realpath($ARGV[$index]);
  next unless defined $file && -f $file && -s $file <= 15 * 1024 * 1024;
  open(my $source, "<:raw", $file) or next;
  read($source, my $head, 1_000_000);
  my ($kind, $width, $height) = kind_and_size($head // "");
  next unless $kind && $width && $height && $width * $height <= 16_000_000;
  my $name = md5_hex(join "\0", $file, (stat $file)[9, 7]) . ".$kind";
  my $link = "$folder/$name";
  symlink($file, $link) unless -l $link;
  print join("\t", $index, $name, $width, $height), "\n" if -l $link;
}`;

function pathsOf({ text, isTyped, folder: place }) {
  if (!mayHaveImages(text)) return [];
  const written = isTyped ? typedPathsIn(text) : [...imagePathsIn(text).filter((path) => !/^(?:[~/]|[a-z][a-z\d+.-]*:)/i.test(path)).map((path) => `${place}/${path}`), ...filePathsIn(text)];
  return [...new Set(written.filter(isImage))].slice(0, mostInMessage);
}

async function link(paths) {
  const { code, stdout } = await exec("perl", ["-e", linkScript, `${appHome()}/${folder}`, ...paths]).catch(() => ({ code: 1 }));
  if (code) return new Map();
  return new Map(stdout.split("\n").filter(Boolean).map((line) => line.split("\t")).map(([index, name, width, height]) => {
    const scale = Math.min(1, widest / width, tallest / height);
    return [paths[index], { path: paths[index], source: `${folder}/${name}`, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }];
  }));
}

export class ChatImages {
  constructor() {
    this.messages = null;
    this.shown = new Map();
  }

  follow(messages, describe, cx) {
    if (this.messages === messages) return;
    this.messages = messages;
    cx.spawn((cx) => this.read(messages.map(describe).filter(Boolean), cx));
  }

  async read(messages, cx) {
    const kept = new Map(messages.map(({ id }) => [id, this.shown.get(id)]).filter(([, images]) => images));
    const added = messages.filter(({ id }) => !kept.has(id)).map((message) => [message.id, pathsOf(message)]);
    this.shown = new Map([...kept, ...added.map(([id]) => [id, []])]);
    const paths = [...new Set(added.flatMap(([, given]) => given))].slice(-mostAtOnce);
    if (!paths.length) return;
    const found = await link(paths);
    if (!found.size) return;
    added.filter(([id]) => this.shown.has(id)).forEach(([id, given]) => this.shown.set(id, given.map((path) => found.get(path)).filter(Boolean)));
    cx.notify();
  }

  under(id, content, place = (row) => row) {
    const images = this.shown.get(id) ?? [];
    if (!images.length) return content;
    return v_flex().min_w(0).gap(8).child(content).child(place(h_flex().id(`images-${id}`).flex_wrap()).gap(8).children(images.map(({ path, source, width, height }, index) => div()
      .id(`image-${id}-${index}`)
      .flex_none()
      .rounded(10)
      .overflow_hidden()
      .border(1)
      .border_color(theme().border)
      .cursor_pointer()
      .tooltip(path)
      .on_click(() => openFile(path))
      .child(image(source).w(width).h(height)))));
  }
}
