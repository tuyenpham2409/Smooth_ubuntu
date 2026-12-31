#!/bin/bash
# Installs glassbar@local for this user, or removes it again with --remove. No root, no system files.
# GNOME on Wayland loads new extension code at the next login.
# With --claude it also adds the part to Claude Code that tells the bar how much of the limits is used.
set -eu
UUID=glassbar@local
SRC=$(cd "$(dirname "$0")/.." && pwd)/$UUID
DEST=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID
LIST=$(gsettings get org.gnome.shell enabled-extensions)

set_list() { gsettings set org.gnome.shell enabled-extensions "$(python3 -I -c '
import ast, sys
items = ast.literal_eval(sys.argv[1].removeprefix("@as "))
items = [i for i in items if i != sys.argv[2]] + ([sys.argv[2]] if sys.argv[3] == "add" else [])
print(items)' "$LIST" "$UUID" "$1")"; }

if [ "${1:-}" = --remove ]; then
  if command -v claude > /dev/null && claude plugin list 2> /dev/null | grep -q glassbar-limit; then
    claude plugin uninstall glassbar-limit@glassbar; claude plugin marketplace remove glassbar
  fi
  set_list remove; rm -rf "$DEST"; echo "Removed. It disappears at once."
else
  rm -rf "$DEST"; mkdir -p "$(dirname "$DEST")"; cp -r "$SRC" "$DEST"
  glib-compile-schemas --strict "$DEST/schemas"
  set_list add; echo "Installed in $DEST. Log out and in once to load it."
  if [ "${1:-}" = --claude ]; then
    claude plugin marketplace add "$DEST/claude"; claude plugin install glassbar-limit@glassbar --scope user
  fi
fi
