#!/bin/sh
set -eu

source_folder=$(cd "$(dirname "$0")" && pwd)
target=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
programs="$target/programs.json"

stop() {
  printf '%s\n' "$1" >&2
  exit 1
}

command -v herdr-app >/dev/null || stop "herdr-app was not found."
command -v sqlite3 >/dev/null || stop "sqlite3 was not found."
[ -d "$target" ] || stop "The folder $target does not exist. Open Herdr once and try again."

if [ ! -f "$target/mods/bots/.source" ]; then
  [ ! -e "$target/mods/bots" ] || stop "There is already a mod named bots in $target/mods. Move or rename it before installing."
  [ ! -e "$target/layouts/bots.json" ] || stop "There is already a layout named bots in $target/layouts. Move or rename it before installing."
fi

mkdir -p "$target/mods/bots" "$target/layouts"
for item in "$source_folder"/mods/bots/* "$source_folder"/mods/bots/.source; do
  [ ! -e "$item" ] || [ "${item##*/}" = command ] || cp -R "$item" "$target/mods/bots/"
done
mkdir -p "$target/mods/bots/command"
cp -p "$source_folder/mods/bots/command/bots" "$target/mods/bots/command/bots.new"
mv -f "$target/mods/bots/command/bots.new" "$target/mods/bots/command/bots"
cp "$source_folder/layouts/bots.json" "$target/layouts/bots.json"

if command -v jq >/dev/null; then
  [ -f "$programs" ] || printf '{}\n' > "$programs"
  updated=$(jq '.programs.devin //= {name: "Devin", run: ["devin"]} | .programs.droid //= {name: "Droid", run: ["droid"]}' "$programs")
  cp "$programs" "$programs.before"
  printf '%s\n' "$updated" > "$programs"
fi
command -v jq >/dev/null || printf '%s\n' "jq was not found. Add the agents to $programs by hand (see the README)."

link_command() {
  command_file="$target/mods/bots/command/bots"
  link="$HOME/.local/bin/bots"
  if [ "$target" != "$HOME/.config/herdr-app" ]; then
    printf '%s\n' "HERDR_APP_HOME is set, so $link was not touched. The command of this copy is $command_file"
    return
  fi
  linked=$(readlink "$link" || true)
  if [ "$linked" != "$command_file" ] && { [ -e "$link" ] || [ -L "$link" ]; }; then
    printf '%s\n' "There is already another $link, and it was not changed. The command is $command_file"
    return
  fi
  if [ -z "$linked" ] && ! { mkdir -p "$HOME/.local/bin" && ln -s "$command_file" "$link"; }; then
    printf '%s\n' "$link could not be made. The command is $command_file"
    return
  fi
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) printf '%s\n' "$HOME/.local/bin is not in your PATH. Add it, so that the bots find the command bots." ;;
  esac
}

link_command
herdr-app check "$target/mods/bots"
printf '%s\n' "Installed. To open it: herdr-app do layout.switch --name bots"
