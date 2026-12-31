"""Sums up "run.sh soak". Reads its rows: kind, minute, RAM MB, GPU MiB, actors, timers, open files, longest step ms, round."""
import statistics as st
import sys

rows, others = {}, []
for line in sys.stdin:
    f = line.split()
    if len(f) == 9 and f[0] in ("ours", "plain", "still"):
        rows.setdefault(f[0], []).append([float(x) for x in f[1:]])
    elif line.strip() != "done":
        others.append(line.rstrip())
print("\n".join(others))
NAMES = ("RAM MB", "GPU MiB", "actors", "timers", "open files")


def growth(kind, column):
    """The last third against the second third: the first one is warming up."""
    v = [r[column] for r in rows[kind]]
    n = max(1, len(v) // 3)
    return st.mean(v[-n:]) - st.mean(v[n:2 * n])


if any(r[-1][0] < 10 for r in rows.values()):
    print("note  under 10 minutes this only shows that the test works: everything is still warming up")
for kind, r in rows.items():
    step = max(1, len(r) // 10)
    print(f"      {kind}: {r[-1][0]:.0f} minutes, {r[-1][7]:.0f} rounds, longest step {max(x[6] for x in r):.1f} ms")
    for column, name in enumerate(NAMES, 1):
        print(f"        {name:11}" + " ".join(f"{x[column]:7.1f}" for x in r[::step]) + f"   growth {growth(kind, column):+.1f}")


def check(name, value, limit):
    print(("ok    " if value < limit else "FAIL  ") + f"{name}: {value:+.2f}, limit {limit}")


def per_round(kind, column):
    """Without the extension there is less to do, so more rounds fit into the same time."""
    return growth(kind, column) / max(1, growth(kind, 7))


# Plugging in a screen makes GNOME 46.2 itself keep some 75 MiB of GPU memory, every sixth round: hence 1 MiB of room.
for column, each, limit in ((1, 0.1, 5), (2, 1, 5), (3, 0.05, 0.5), (4, 0.05, 1.5), (5, 0.05, 2)):
    check(f"{NAMES[column - 1]} in each round, next to no extension", per_round("ours", column) - per_round("plain", column), each)
    check(f"{NAMES[column - 1]} do not grow while nobody touches it", growth("still", column), limit)
print("done")
