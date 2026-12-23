#!/usr/bin/env python3
"""Run a command and end it when it takes too much memory or the disk gets too full. macOS.

guard.py [--max-gb 20] [--min-free-gb 105] [--need-free-gb 110] [--hold-s 300] [--not-while TEXT] [--every-s 2] -- command...

Watching starts before the command does. Memory is the system's own "footprint" of the command and its children, which counts
compressed and swapped pages. Only processes this script started are ever ended. Exit 75 means it refused to start or stepped in.
"""
import argparse, ctypes, os, shutil, signal, subprocess, sys, threading, time
GB = 1024 ** 3; lib = ctypes.CDLL("/usr/lib/libproc.dylib")


def footprint(pid):
    buf = (ctypes.c_uint64 * 64)()  # rusage_info_v4: 16 bytes of uuid, then 64-bit counters; ri_phys_footprint is the 8th
    return buf[2 + 7] if lib.proc_pid_rusage(pid, 4, ctypes.byref(buf)) == 0 else 0


def table():
    rows = [l.split(None, 2) for l in subprocess.run(["ps", "-axo", "pid=,ppid=,command="], capture_output=True, text=True, errors="replace").stdout.splitlines()]
    return [(int(r[0]), int(r[1]), r[2] if len(r) > 2 else "") for r in rows]


def family(root, rows):
    kids, todo = [root], [root]
    while todo:
        p = todo.pop(); new = [a for a, b, _ in rows if b == p and a not in kids]; kids += new; todo += new
    return kids


def main():
    a = argparse.ArgumentParser(); add = a.add_argument
    add("--max-gb", type=float, default=20); add("--min-free-gb", type=float, default=105); add("--need-free-gb", type=float, default=110)
    add("--hold-s", type=float, default=300); add("--not-while", default=""); add("--every-s", type=float, default=2); add("--volume", default=os.path.expanduser("~"))
    add("command", nargs=argparse.REMAINDER); o = a.parse_args(); cmd = o.command[1:] if o.command[:1] == ["--"] else o.command
    say = lambda t: print(time.strftime("%H:%M:%S ") + "guard: " + t, flush=True); free = lambda: shutil.disk_usage(o.volume).free / GB
    other = lambda rows: next((p for p, _, c in rows if o.not_while and o.not_while in c and "MacOS/UnrealEditor" in c and "guard.py" not in c and p != os.getpid()), None)
    child, why, peak, armed = [None], [None], [0.0], threading.Event()

    def watch():
        while True:
            armed.set()
            if child[0] and child[0].poll() is None:
                rows = table(); mine = family(child[0].pid, rows); used = sum(map(footprint, mine)) / GB; peak[0] = max(peak[0], used); f = free(); busy = other(rows)
                why[0] = f"memory {used:.1f} GB" if used > o.max_gb else f"only {f:.0f} GB free" if f < o.min_free_gb else f"another editor started ({busy})" if busy else None
                if why[0]:
                    say(f"ending {child[0].pid}: {why[0]}")
                    for p in reversed(mine):
                        try: os.kill(p, signal.SIGKILL)
                        except ProcessLookupError: pass
                    return
            time.sleep(o.every_s)

    start = time.time()
    while True:
        f, busy = free(), other(table())
        if f <= o.need_free_gb or busy: say(f"not starting: {f:.0f} GB free, need more than {o.need_free_gb:.0f}" + (f"; editor {busy} is running" if busy else "")); return 75
        if time.time() - start >= o.hold_s: break
        time.sleep(min(5, o.every_s * 2))
    threading.Thread(target=watch, daemon=True).start(); armed.wait()
    child[0] = subprocess.Popen(cmd); say(f"started {child[0].pid}, limit {o.max_gb:g} GB of memory, {o.min_free_gb:g} GB free")
    for s in (signal.SIGTERM, signal.SIGINT): signal.signal(s, lambda *_: child[0].terminate())
    code = child[0].wait(); time.sleep(0.2); say(f"ended with {code}, peak {peak[0]:.1f} GB" + (f", stepped in: {why[0]}" if why[0] else ""))
    return 75 if why[0] else code


if __name__ == "__main__": sys.exit(main())
