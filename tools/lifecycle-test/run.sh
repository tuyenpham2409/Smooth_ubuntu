#!/bin/bash
# Runs the on/off prototype in an isolated, headless GNOME Shell. The live session and its settings are not touched.
#   run.sh fade|cycle|power      real UPower (read only)
#   run.sh battery               simulated UPower on a private bus, starts "on battery"
#   run.sh coexist               with the extensions and dock settings of this machine
set -u
T=${1:?usage: run.sh fade|cycle|battery|coexist|power}; H=$(cd "$(dirname "$0")" && pwd); W=$(mktemp -d); trap 'for _ in 1 2 3 4 5; do rm -rf "$W" 2>/dev/null && break; sleep 0.5; done' EXIT  # helpers of the test session may still be writing
EXTS=""; MODE=user; KEYS=""; BUS=system; [ "$T" = battery ] && BUS=session
mkdir -p "$W"/{config/glib-2.0/settings,data/gnome-shell/extensions,cache,state,run}; chmod 700 "$W/run"
X=$W/data/gnome-shell/extensions; cp -r "$H/extension" "$X/lifecycle@local"; glib-compile-schemas "$X/lifecycle@local/schemas"
if [ "$T" = coexist ]; then
  MODE=ubuntu; EXTS=$(gsettings get org.gnome.shell enabled-extensions | sed -e "s/^@as //" -e "s/^\[/,/" -e "s/\]$//"); cp -r ~/.local/share/gnome-shell/extensions/. "$X/" 2>/dev/null
  KEYS="[org/gnome/shell/extensions/dash-to-dock]\n"; for k in dock-position dock-fixed autohide intellihide extend-height multi-monitor dash-max-icon-size; do KEYS+="$k=$(gsettings get org.gnome.shell.extensions.dash-to-dock $k)\n"; done
fi
WP=$(gsettings get org.gnome.desktop.background picture-uri)
printf "[org/gnome/shell]\nenabled-extensions=['lifecycle@local'$EXTS]\nwelcome-dialog-last-shown-version='99'\n[org/gnome/desktop/background]\npicture-uri=$WP\npicture-uri-dark=$WP\n$KEYS" > "$W/config/glib-2.0/settings/keyfile"
env -u DISPLAY -u WAYLAND_DISPLAY -u GNOME_SHELL_SESSION_MODE GIO_USE_VFS=local GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$W/config" XDG_DATA_HOME="$W/data" XDG_CACHE_HOME="$W/cache" XDG_STATE_HOME="$W/state" XDG_RUNTIME_DIR="$W/run" \
  GB_OUT="$W/out.json" GB_TEST="$T" GB_BUS=$BUS GB_BATT=1 GB_MODE=static GB_BLUR="$H/blur.png" GB_T0=$(date +%s%3N) \
  timeout 180 dbus-run-session -- sh -c "[ $BUS = session ] && gjs '$H/mock-upower.js' & exec gnome-shell --headless --no-x11 --wayland-display=lifecycle --mode=$MODE --virtual-monitor 2560x1440 --virtual-monitor 1920x1080" > "$W/log.txt" 2>&1
if [ -s "$W/out.json" ]; then cat "$W/out.json"; echo; else tail -20 "$W/log.txt"; exit 1; fi
