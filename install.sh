#!/bin/sh
set -eu

source_folder=$(cd "$(dirname "$0")" && pwd)
target=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
programs="$target/programs.json"

stop() {
  printf '%s\n' "$1" >&2
  exit 1
}

if ! command -v herdr-app >/dev/null; then
  [ ! -x "$HOME/.local/bin/herdr-app" ] || stop "herdr-app is in $HOME/.local/bin, which is not in your PATH. Add that folder to your PATH and try again."
  stop "herdr-app was not found."
fi
command -v sqlite3 >/dev/null || stop "sqlite3 was not found."
[ -d "$target" ] || stop "The folder $target does not exist. Open Herdr once and try again."

if [ ! -f "$target/mods/bots/.source" ]; then
  [ ! -e "$target/mods/bots" ] || stop "There is already a mod named bots in $target/mods. Move or rename it before installing."
  [ ! -e "$target/layouts/bots.json" ] || stop "There is already a layout named bots in $target/layouts. Move or rename it before installing."
fi

ask_sqlite() {
  sqlite3 -batch -init /dev/null :memory: "$1" 2>/dev/null
}

quoted() {
  printf '%s' "$1" | sed "s/'/''/g"
}

programs_file=$programs
[ ! -L "$programs" ] || { [ -e "$programs" ] && programs_file=$(perl -MCwd=realpath -e 'print realpath(shift)' "$programs"); } || stop "$programs is a link to a file that was not found. Nothing was installed."
known_programs='{}'
[ ! -e "$programs_file" ] || known_programs=$(cat "$programs_file") || stop "$programs could not be read. Nothing was installed."
is_known=$(ask_sqlite "select case when json_valid(text) then json_type(text) = 'object' and coalesce(json_type(text, '$.programs'), 'object') = 'object' else 0 end from (select '$(quoted "$known_programs")' as text)") || is_known=0
[ "$is_known" = 1 ] || stop "$programs is not valid JSON, or has a format that this script doesn't know. Correct it and try again. Nothing was installed."

with_agent() {
  ask_sqlite "select iif(json_extract(text, '$.programs.$2') is null, json_set(text, '$.programs.$2', json('{\"name\":\"$3\",\"run\":[\"$2\"]}')), text) from (select '$(quoted "$1")' as text)"
}

with_devin=$(with_agent "$known_programs" devin Devin) || stop "$programs could not be prepared. Nothing was installed."
all_programs=$(with_agent "$with_devin" droid Droid) || stop "$programs could not be prepared. Nothing was installed."

mkdir -p "$target/mods/bots" "$target/layouts"
for item in "$source_folder"/mods/bots/* "$source_folder"/mods/bots/.source; do
  [ ! -e "$item" ] || [ "${item##*/}" = command ] || cp -R "$item" "$target/mods/bots/"
done
mkdir -p "$target/mods/bots/command"
cp -p "$source_folder/mods/bots/command/bots" "$target/mods/bots/command/bots.new"
mv -f "$target/mods/bots/command/bots.new" "$target/mods/bots/command/bots"
cp "$source_folder/layouts/bots.json" "$target/layouts/bots.json"

save_programs() {
  temporary=$(mktemp "$programs_file.XXXXXX") || return 1
  { [ ! -e "$programs_file" ] || cp -p "$programs_file" "$programs.before"; } &&
    { [ ! -e "$programs_file" ] || cp -p "$programs_file" "$temporary"; } &&
    printf '%s\n' "$1" > "$temporary" &&
    mv -f "$temporary" "$programs_file" && return
  rm -f "$temporary"
  return 1
}

if [ "$all_programs" != "$known_programs" ]; then
  readable=$(ask_sqlite "select json_pretty('$(quoted "$all_programs")')") || readable=$all_programs
  save_programs "$readable" || stop "$programs could not be written, and it was not changed. Devin and Droid may not appear in New bot."
fi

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
