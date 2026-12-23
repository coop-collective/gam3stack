#!/usr/bin/env python3
"""Download the Poly Haven CC0 models and surfaces named in cc0.json. No account needed. fetch_cc0.py DEST [EXISTING]

EXISTING is an earlier download folder (models/<id>/<id>.bin); a mesh file of the right size there is cloned, not fetched.
"""
import concurrent.futures as cf, hashlib, json, os, shutil, subprocess, sys, urllib.request
here = os.path.dirname(os.path.abspath(__file__)); cfg = json.load(open(os.path.join(here, "..", "cc0.json")))
dest = os.path.abspath(sys.argv[1]); old = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else None
UA = {"User-Agent": "world-kit-fetch/1.0"}
api = lambda i: json.load(urllib.request.urlopen(urllib.request.Request("https://api.polyhaven.com/files/" + i, headers=UA), timeout=60))

def fetch(job):
    url, path, size, md5, local = job
    if os.path.exists(path) and os.path.getsize(path) == size: return 0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if local and os.path.exists(local) and os.path.getsize(local) == size:
        if subprocess.call(["cp", "-c", local, path], stderr=subprocess.DEVNULL): shutil.copy(local, path)
        return 0
    tmp = path + ".part"; h = hashlib.md5()
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300) as r, open(tmp, "wb") as f:
        while b := r.read(1 << 20): f.write(b); h.update(b)
    if md5 and h.hexdigest() != md5: os.remove(tmp); raise SystemExit("bad checksum " + url)
    os.rename(tmp, path); return size

jobs, missing = [], []
for i, m in cfg["models"].items():
    try: f = api(i)
    except Exception as e: missing.append(f"{i}: {e}"); continue
    res = m["res"] if m["res"] in f["gltf"] else sorted(f["gltf"])[-1]
    g = f["gltf"][res]["gltf"]; d = f"{dest}/models/{i}"
    jobs.append((g["url"], f"{d}/{i}.gltf", g["size"], g["md5"], None))
    for rel, x in g["include"].items():
        assert ".." not in rel and not rel.startswith("/")
        jobs.append((x["url"], f"{d}/{rel}", x["size"], x["md5"], f"{old}/models/{i}/{rel}" if old and rel.endswith(".bin") else None))
    for name, x in f.items():                     # cut-out masks are not part of the glTF
        if name.lower().endswith(("alpha", "mask", "opacity")) and res in x:
            y = x[res].get("png") or x[res].get("jpg")
            if y: jobs.append((y["url"], f"{d}/textures/{os.path.basename(y['url'])}", y["size"], y["md5"], None))
for i in cfg["surfaces"]:
    try: f = api(i)
    except Exception as e: missing.append(f"{i}: {e}"); continue
    for kind, out in (("Diffuse", "color"), ("nor_dx", "normal"), ("arm", "arm"), ("Displacement", "height")):
        if kind in f:
            fmt = f[kind].get("4k") or f[kind].get("2k"); y = fmt.get("jpg") or fmt.get("png")
            jobs.append((y["url"], f"{dest}/surfaces/{i}/{out}{os.path.splitext(y['url'])[1]}", y["size"], y["md5"], None))
print(f"{len(jobs)} files, {sum(j[2] for j in jobs) / 1e9:.2f} GB")
with cf.ThreadPoolExecutor(6) as ex: got = sum(ex.map(fetch, jobs))
print(f"fetched {got / 1e9:.2f} GB"); print("\n".join(["missing:"] + missing) if missing else "nothing missing")
