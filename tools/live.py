#!/usr/bin/env python3
"""Watches the GNOME Shell of the live session; only reads. live.py [minutes] [seconds between samples]"""
import glob, os, re, statistics as st, sys, time

minutes, every = float(sys.argv[1]) if len(sys.argv) > 1 else 5, float(sys.argv[2]) if len(sys.argv) > 2 else 30


def read(path):
    try:
        return open(path).read()
    except OSError:
        return ""


def shell():
    """The one that belongs to a real session, not a test."""
    for path in glob.glob("/proc/[0-9]*/comm"):
        folder = os.path.dirname(path)
        if read(path).strip() == "gnome-shell" and os.stat(folder).st_uid == os.getuid() and "--headless" not in read(f"{folder}/cmdline"):
            return folder


def gpu(folder):
    seen, kib = set(), 0
    for fd in os.listdir(f"{folder}/fdinfo"):
        text = read(f"{folder}/fdinfo/{fd}")
        client = re.search(r"drm-client-id:\s*(\d+)", text)
        if client and client[1] not in seen:
            seen.add(client[1])
            kib += sum(map(int, re.findall(r"^drm-memory-(?:vram|gtt):\s*(\d+)", text, re.M)))
    return kib / 1024


def cpu(folder):
    return sum(int(read(f"{t}/schedstat").split()[0]) for t in glob.glob(f"{folder}/task/*") if read(f"{t}/schedstat")) / 1e9


folder = shell()
if not folder:
    sys.exit("no GNOME Shell of a live session found")
battery = "/sys/class/power_supply/BAT0"
chip = next((p for d in glob.glob("/sys/class/hwmon/*") if read(f"{d}/name").strip() == "amdgpu" for p in glob.glob(f"{d}/power1_*") if p.endswith(("input", "average"))), "")
print(f"gnome-shell {os.path.basename(folder)}\n minute  CPU %   RAM MB  GPU MiB  battery W  chip W  plugged in", flush=True)
rows, start, last, used = [], time.time(), time.time(), cpu(folder)
while time.time() - start < minutes * 60:
    time.sleep(every)
    if not os.path.exists(folder):
        print("the session ended")
        break
    t, now_used = time.time(), cpu(folder)
    memory = sum(map(int, re.findall(r"^Private_(?:Dirty|Clean):\s+(\d+)", read(f"{folder}/smaps_rollup"), re.M))) / 1024
    watts = int(read(f"{battery}/current_now") or 0) * int(read(f"{battery}/voltage_now") or 0) / 1e12
    rows.append((100 * (now_used - used) / (t - last), memory, gpu(folder), watts, int(read(chip) or 0) / 1e6 if chip else 0, read("/sys/class/power_supply/AC/online").strip()))
    print(f"{(t - start) / 60:7.1f} {rows[-1][0]:6.2f} {memory:8.1f} {rows[-1][2]:8.1f} {watts:10.2f} {rows[-1][4]:7.2f}  {'yes' if rows[-1][5] == '1' else 'no'}", flush=True)
    last, used = t, now_used
if rows:
    print("   mean " + " ".join(f"{st.mean(r[i] for r in rows):{w}.2f}" for i, w in enumerate((6, 8, 8, 10, 7))))
