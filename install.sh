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
cp -R "$source_folder/mods/bots/." "$target/mods/bots/"
cp "$source_folder/layouts/bots.json" "$target/layouts/bots.json"

if command -v jq >/dev/null; then
  [ -f "$programs" ] || printf '{}\n' > "$programs"
  updated=$(jq '.programs.devin //= {name: "Devin", run: ["devin"]} | .programs.droid //= {name: "Droid", run: ["droid"]}' "$programs")
  cp "$programs" "$programs.before"
  printf '%s\n' "$updated" > "$programs"
fi
command -v jq >/dev/null || printf '%s\n' "jq was not found. Add the agents to $programs by hand (see the README)."

herdr-app check "$target/mods/bots"
printf '%s\n' "Installed. To open it: herdr-app do layout.switch --name bots"
