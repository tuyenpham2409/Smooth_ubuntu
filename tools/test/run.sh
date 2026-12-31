#!/bin/bash
# Tests glassbar@local in an isolated, headless GNOME Shell. The live session and its settings are not touched.
#   run.sh                 everything except cost, soak and energy, about 4 minutes
#   run.sh panel|topbar|media|bar|switcher|battery|cycle|screens|coexist|noanim
#   run.sh speed           time taken on the main thread; run it alone
#   run.sh cost            CPU, RAM and GPU memory, about 6 minutes; run it alone and leave the machine idle
#   run.sh soak            weeks of use in half an hour (GB_MINUTES): does anything grow?
#   run.sh photos          the pictures in docs/images, with a made-up wallpaper and figures
#   run.sh energy          waits for the charger to be unplugged, then takes 15 minutes; leave the machine alone
# Screenshots go to $SHOTS when it is set.
set -u; export GB_MINUTES=${GB_MINUTES:-30}
H=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$H/../.." && pwd); CASE=${1:-all}

# At most 3 sessions at a time. Each needs about 16 of the 128 inotify instances a user gets; when those run out,
# programs of the live session fail too (with 7 sessions the desktop icons did).
slot() { while [ "$(jobs -rp | wc -l)" -ge 3 ]; do wait -n; done; }

if [ "$CASE" = all ]; then
  O=$(mktemp -d); trap 'rm -rf "$O"' EXIT; bad=0
  if command grep -nE "gi://(Soup|NM)|Gio\.(Socket|Tcp|Tls|Network)|https?://|spawn|Subprocess" "$ROOT"/glassbar@local/*.js; then echo "FAIL  network or process use in the extension"; bad=1; else echo "ok    extension uses no network and starts no process"; fi
  for c in bar topbar cycle panel battery media screens switcher coexist noanim; do slot; "$0" $c > "$O/$c" 2>&1 & done; wait
  timeout 60 gjs -m "$H/sensors-check.js" > "$O/sensors" 2>&1; sleep 2; "$0" speed > "$O/speed" 2>&1
  for c in sensors speed panel topbar media bar switcher battery cycle screens coexist noanim; do echo "== $c"; command cat "$O/$c"; command grep -q '^done' "$O/$c" && ! command grep -q '^FAIL' "$O/$c" || bad=1; done
  [ $bad = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"; exit $bad
fi

if [ "$CASE" = photos ]; then
  O=$(mktemp -d); trap 'rm -rf "$O"' EXIT; SHOTS=$O "$0" photos-take | tee "$O/out"; python3 -I "$H/photos.py" "$O" "$ROOT/docs/images"; exit
fi

if [ "$CASE" = soak ]; then
  O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
  for s in ours plain still; do "$0" soak-$s > "$O/$s" 2>&1 & done; wait
  command cat "$O"/* | python3 -I "$H/soak.py"; exit
fi

if [ "$CASE" = energy ]; then # waits until the charger is unplugged; the bar itself runs in a test session that takes it for plugged in
  O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
  for d in /sys/class/hwmon/*; do [ "$(command cat $d/name)" = amdgpu ] && export GB_POWER=$(ls $d/power1_input $d/power1_average 2>/dev/null | head -1); done
  if [ -z "${GB_ON_AC:-}" ]; then
    for _ in $(seq 2400); do [ "$(command cat /sys/class/power_supply/AC/online)" = 0 ] && break; sleep 3; done; sleep 45 # settling down
  fi
  python3 -I "$ROOT/tools/live.py" 2 5 > "$O/live"; n=0
  for s in ${GB_STATES:-absent closed music music closed absent absent closed music music closed absent}; do
    [ -z "${GB_ON_AC:-}" ] && [ "$(command cat /sys/class/power_supply/AC/online)" = 1 ] && { echo "note  plugged in again, stopped early"; break; }
    n=$((n + 1)); "$0" cost-$s > "$O/run$n" 2>&1
  done
  command cat "$O/live"; command cat "$O"/run* | command grep -v '^done' | python3 -I -c '
import statistics as st, sys
runs = {}
for line in sys.stdin:
    f = line.split()
    if f and f[0] == "power": runs.setdefault(f[1], []).append([tuple(map(float, x.split("/"))) for x in f[2:]])
    elif len(f) != 7: print(line.rstrip())
for i, name in enumerate(("whole machine, from the battery", "chip")):
    mean = {k: [st.mean(x[i] for x in r) for r in v] for k, v in runs.items()}
    print(f"      {name}:")
    for k, v in mean.items():
        se = (st.stdev(v) / len(v) ** 0.5) if len(v) > 1 else float("nan")
        print(f"        {k:8} {st.mean(v):6.2f} W +/- {se:.2f}   runs: " + " ".join(f"{x:.2f}" for x in v) + f"   next to absent {st.mean(v) - st.mean(mean["absent"]):+.2f}")
print("done")'
  exit
fi

if [ "$CASE" = cost ]; then
  O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
  for r in 1 2; do for s in absent off closed open music video videobar toggled calendar; do slot; "$0" cost-$s > "$O/$s$r" 2>&1 & done; done
  for r in 3 4 5; do for s in absent closed toggled calendar; do slot; "$0" cost-$s > "$O/$s$r" 2>&1 & done; done; wait # small differences
  command cat "$O"/* | command grep -E '^(FAIL|note)'
  command cat "$O"/* | python3 -I -c '
import sys, statistics as st
STATES = ("absent", "off", "closed", "open", "music", "video", "videobar")
rows = {}
for line in sys.stdin:
    f = line.split()
    if len(f) == 7 and f[0] in STATES + ("toggled", "calendar"): rows.setdefault(f[0], []).append([float(x) for x in f[1:]])
cpu = {k: [w for r in v for w in r[:3]] for k, v in rows.items()}
mean = lambda k, i: st.mean(r[i] for r in rows[k])
for k in STATES:
    print(f"      {k:8} CPU {st.mean(cpu[k]):.2f}% of one core (+/- {st.stdev(cpu[k]) / len(cpu[k]) ** 0.5:.2f}), RAM {mean(k, 3):.1f} MB, GPU memory {mean(k, 4):.1f} MiB, {mean(k, 5) / 45:.1f} frames/s")
def check(name, state, value, limit): print(("ok    " if value < limit else "FAIL  ") + f"{name} when {state}: {value:+.2f}, limit {limit}")
for state, limits in {"off": (0.1, 2, 5), "closed": (0.3, 40, 30), "open": (5, 40, 30), "music": (2, 40, 30)}.items():
    check("CPU %", state, st.mean(cpu[state]) - st.mean(cpu["absent"]), limits[0])
    check("RAM MB", state, mean(state, 3) - mean("absent", 3), limits[1])
    if state != "off": check("GPU MiB", state, mean(state, 4) - mean("absent", 4), limits[2])
check("GPU MiB", "off after 6 times on and off and a clean-up, next to the calendar of GNOME", mean("toggled", 4) - mean("calendar", 4), 5)
waiting = mean("toggled", 5) - mean("calendar", 5)
print(f"note  GPU MiB still waiting for that clean-up: {waiting:+.2f}")
check("CPU % with a video below", "the bar is over it", st.mean(cpu["videobar"]) - st.mean(cpu["video"]), 5)
check("GPU MiB with a video below", "the bar is over it", mean("videobar", 4) - mean("video", 4), 30)
print("done")'
  exit
fi

W=$(mktemp -d); trap 'for _ in 1 2 3 4 5; do rm -rf "$W" 2>/dev/null && break; sleep 0.5; done' EXIT  # helpers of the test session may still be writing
mkdir -p "$W"/{config/glib-2.0/settings,data/gnome-shell/extensions,cache,state,run}; chmod 700 "$W/run"
X=$W/data/gnome-shell/extensions; cp -r "$ROOT/glassbar@local" "$X/"; glib-compile-schemas "$X/glassbar@local/schemas"; cp -r "$H/driver" "$X/gbtest@local"
MODE=user; EXTS=""; KEYS=""; FAVOURITES=""; IFACE="enable-hot-corners=true\ntext-scaling-factor=$(gsettings get org.gnome.desktop.interface text-scaling-factor)\n"
[ "$CASE" = noanim ] && IFACE+="enable-animations=false\n"
if [ "$CASE" = coexist ]; then
  MODE=ubuntu; EXTS=$(gsettings get org.gnome.shell enabled-extensions | sed -e "s/^@as //" -e "s/'glassbar@local',\? \?//" -e "s/^\[/,/" -e "s/, \?\]$/]/" -e "s/\]$//")
  for e in ~/.local/share/gnome-shell/extensions/*/; do [ "$(basename "$e")" = glassbar@local ] || cp -r "$e" "$X/"; done
  IFACE+="color-scheme='prefer-dark'\ngtk-theme=$(gsettings get org.gnome.desktop.interface gtk-theme)\n"
  KEYS="[org/gnome/shell/extensions/dash-to-dock]\n"; for k in dock-position dock-fixed autohide intellihide extend-height multi-monitor dash-max-icon-size; do KEYS+="$k=$(gsettings get org.gnome.shell.extensions.dash-to-dock $k)\n"; done
fi
mkdir -p "$W/files"; echo "XDG_DESKTOP_DIR=\"$W/files\"" > "$W/config/user-dirs.dirs"  # an empty folder, not the user's
[[ "$CASE" =~ ^(bar|topbar|media)$ ]] && FAVOURITES="favorite-apps=['org.gnome.Nautilus.desktop', 'org.gnome.Terminal.desktop', 'org.gnome.TextEditor.desktop', 'org.gnome.Settings.desktop', 'org.gnome.clocks.desktop']\n"
if [ "$CASE" = speed ] || [ "$CASE" = coexist ] || [[ "$CASE" = cost-* ]]; then  # the real list of folders and recent files, only read
  cp ~/.config/user-dirs.dirs "$W/config/"; cp ~/.local/share/recently-used.xbel "$W/data/" 2>/dev/null
  FAVOURITES="favorite-apps=$(gsettings get org.gnome.shell favorite-apps)\n"
fi
WP=$(gsettings get org.gnome.desktop.background picture-uri); SCREENS="--virtual-monitor 2560x1440 --virtual-monitor 1920x1080"
if [ "$CASE" = photos-take ]; then  # nothing of the user's
  IFACE+="color-scheme='prefer-dark'\ngtk-theme='Yaru-dark'\n"
  python3 -I "$H/photos.py" "$W/wallpaper.png"; WP="'file://$W/wallpaper.png'"; SCREENS="--virtual-monitor 1920x1080"; FAVOURITES="favorite-apps=["
  for a in Nautilus Terminal TextEditor Calculator clocks Characters Evince eog baobab Logs Settings; do FAVOURITES+="'org.gnome.$a.desktop', "; done; FAVOURITES="${FAVOURITES%, }]\n"
fi
printf "[org/gnome/shell]\nenabled-extensions=['gbtest@local','glassbar@local'$EXTS]\nwelcome-dialog-last-shown-version='99'\n$FAVOURITES[org/gnome/desktop/interface]\n$IFACE[org/gnome/desktop/background]\npicture-uri=$WP\npicture-uri-dark=$WP\n$KEYS" > "$W/config/glib-2.0/settings/keyfile"

SHELL_CMD="gnome-shell --headless --no-x11 --wayland-display=gbtest --mode=$MODE $SCREENS"
# The outer bus plays the system bus with a simulated UPower. "coexist" uses the real one, read only.
if [ "$CASE" = coexist ]; then CMD=(dbus-run-session -- $SHELL_CMD)
else CMD=(dbus-run-session -- sh -c "gjs -m '$H/mock-upower.js' & sleep 0.5; export DBUS_SYSTEM_BUS_ADDRESS=\$DBUS_SESSION_BUS_ADDRESS; exec dbus-run-session -- $SHELL_CMD"); fi
env -u DISPLAY -u WAYLAND_DISPLAY -u GNOME_SHELL_SESSION_MODE GIO_USE_VFS=local GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$W/config" XDG_DATA_HOME="$W/data" XDG_CACHE_HOME="$W/cache" XDG_STATE_HOME="$W/state" XDG_RUNTIME_DIR="$W/run" \
  GB_CASE="$CASE" GB_OUT="$W/out.txt" GB_SHOTS="${SHOTS:-}" GB_HOME="$H" ONBATTERY=$([ "$CASE" = battery ] && echo 1 || echo 0) timeout $([[ "$CASE" = soak-* ]] && echo $((GB_MINUTES * 60 + 240)) || echo 170) "${CMD[@]}" > "$W/log.txt" 2>&1
command cat "$W/out.txt" 2>/dev/null || { echo "FAIL  no result"; tail -20 "$W/log.txt"; }
# Errors that mention the extension count as failures even when every check passed.
if command grep -aE "glassbar" "$W/log.txt" | command grep -aiE "error|warning|critical|exception" | command grep -v "on purpose" | head -5 | sed 's/^/FAIL  log: /' | command grep .; then command grep -a -A8 glassbar "$W/log.txt" | head -30; fi
command grep -aE "JS ERROR|St-CRITICAL|Clutter-CRITICAL|already disposed|has been already" "$W/log.txt" | sort | uniq -c | sort -rn | head -6 | sed 's/^/note  shell log: /'
exit 0
