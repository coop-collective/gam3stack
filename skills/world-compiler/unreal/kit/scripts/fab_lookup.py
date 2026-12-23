#!/usr/bin/env python3
"""Find the public Fab listing of each Megascans ID, without signing in.

  fab_lookup.py out.json NAME_ID [NAME_ID ...]     or   fab_lookup.py out.json @file_with_one_name_per_line

A listing counts as a match only when one of its own download files carries the Megascans ID in its name, so a link
is never guessed. Results that are already in out.json are kept. One request at a time, with a pause.
"""
import datetime, json, os, sys, time, urllib.parse, urllib.request
API = "https://www.fab.com/i/listings"
DAY = datetime.date.today().isoformat()

def get(url):
    for wait in (3, 15, 45):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (kit-listing-check)", "Accept": "application/json"})
            time.sleep(0.7)
            return json.load(urllib.request.urlopen(req, timeout=30))
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            print("  http", e.code, url, flush=True); time.sleep(wait)
        except Exception as e:
            print("  ", e, flush=True); time.sleep(wait)
    raise SystemExit("Fab does not answer; run again later")

def details(uid):
    d = get(f"{API}/{uid}")
    if not d: return None
    lic = [{"name": l["name"], "group": l.get("group"), "price": (l.get("priceTier") or {}).get("price"),
            "currency": (l.get("priceTier") or {}).get("currencyCode")} for l in d["licenses"]]
    text = d.get("description") or ""
    import re
    size = re.search(r"Physical size:</strong>\s*([^<]+)", text)
    return {"title": d["title"], "url": f"https://www.fab.com/listings/{uid}", "publisher": d["user"]["sellerName"], "licences": lic,
            "formats": [f["assetFormatType"]["code"] for f in d["assetFormats"]], "physical_size": size and size.group(1).strip(),
            "ai_forbidden": d.get("isAiForbidden"), "checked": DAY}

def files(uid, fmt="gltf"):
    d = get(f"{API}/{uid}/asset-formats/{fmt}")
    return [{"name": f["name"], "mb": round((f.get("size") or 0) / 1e6), "tris": f.get("faceCount")} for f in (d or {}).get("files", [])]

def find(name):
    mid = name.rsplit("_", 1)[-1]; words = name.rsplit("_", 1)[0].replace("_", " ")
    seen = set()
    for q in (mid, words):
        r = get(f"{API}/search?q={urllib.parse.quote(q)}") or {"results": []}
        for x in r["results"]:
            if x["uid"] in seen or not x["user"]["sellerName"].startswith("Quixel"): continue
            seen.add(x["uid"])
            for fmt in [f["assetFormatType"]["code"] for f in x["assetFormats"] if f["assetFormatType"]["code"] in ("gltf", "fbx", "unreal-engine")]:
                fs = files(x["uid"], fmt)
                if any(mid.lower() in f["name"].lower() for f in fs):
                    return {**details(x["uid"]), "download_format": fmt, "files": fs}
                break
            if len(seen) > 30: break
    return {"url": None, "checked": DAY, "note": "no public listing carries this ID"}

if __name__ == "__main__":
    out, names = sys.argv[1], sys.argv[2:]
    if names and names[0].startswith("@"): names = open(names[0][1:]).read().split()
    db = json.load(open(out)) if os.path.exists(out) else {}
    for i, n in enumerate(names):
        if n in db: continue
        db[n] = find(n); json.dump(db, open(out, "w"), indent=1)
        print(i + 1, len(names), n, "->", db[n].get("title"), db[n]["url"], flush=True)
