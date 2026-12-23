#!/usr/bin/env python3
"""Copy the manifest's Fab assets, and every package they use, from Unreal projects on this machine into the kit project.

clone_sources.py KIT_PROJECT SOURCE_CONTENT_DIR [SOURCE_CONTENT_DIR ...] [--manifest FILE] [--list]

Sources are only read. Copies are APFS clones where possible, so they take no space until changed, and /Game paths stay the same.
References are read from the package files themselves, so no editor is needed. Files already in the kit are left alone.
Kit settings (Nanite, collision, materials) are not in the sources: run setup_kit.py afterwards.
"""
import argparse, json, os, re, subprocess, sys
REF = re.compile(rb"/Game/[A-Za-z0-9_\-+./ ]+"); HERE = os.path.dirname(os.path.abspath(__file__)); EXT = (".uasset", ".umap")


def find(package, roots):
    for r in roots:
        for e in EXT:
            f = os.path.join(r, package[6:] + e)
            if os.path.isfile(f): return f


def references(path):
    data = open(path, "rb").read(); out = set()
    for blob in (data, data.replace(b"\0", b"") if b"/\0G\0a\0m\0e\0" in data else b""):
        out |= {m.decode().split(".")[0].rstrip("/ ") for m in REF.findall(blob)}
    return out


def closure(starts, roots):
    have, lost, todo = {}, [], list(dict.fromkeys(starts))
    while todo:
        p = todo.pop()
        if p in have: continue
        f = find(p, roots)
        if not f:
            if p in starts: lost.append(p)
            continue
        have[p] = f; todo += [r for r in references(f) if r not in have]
    return have, lost


def wanted(manifest):
    out = []
    for entries in json.load(open(manifest))["roles"].values():
        for a in entries:
            if a["source"].get("site") == "Fab": out += [a["asset"], *a.get("textures", {}).values()]
    return out


def main():
    a = argparse.ArgumentParser(); a.add_argument("project"); a.add_argument("sources", nargs="+"); a.add_argument("--list", action="store_true")
    a.add_argument("--manifest", default=os.path.join(HERE, "..", "manifest.json")); o = a.parse_args(); dest = os.path.join(o.project, "Content")
    have, lost = closure(wanted(o.manifest), o.sources); new = size = 0
    for p, f in sorted(have.items()):
        for src in [f] + [os.path.splitext(f)[0] + e for e in (".uexp", ".ubulk", ".uptnl") if os.path.isfile(os.path.splitext(f)[0] + e)]:
            to = os.path.join(dest, p[6:] + os.path.splitext(src)[1]); size += os.path.getsize(src)
            if o.list: print(to); continue
            if os.path.exists(to): continue
            os.makedirs(os.path.dirname(to), exist_ok=True); new += 1
            if subprocess.run(["cp", "-c", src, to], capture_output=True).returncode: subprocess.run(["cp", src, to], check=True)
            os.chmod(to, 0o644)
    print(f"{len(have)} packages, {size / 1e9:.1f} GB, {new} files copied", file=sys.stderr)
    for p in lost: print("not found in any source:", p, file=sys.stderr)
    return 1 if lost else 0


if __name__ == "__main__": sys.exit(main())
