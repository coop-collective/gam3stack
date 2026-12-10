"""Compile the native page decoder and compare sampled elevations with the fine pack."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def verify(root, exe):
    manifest = json.loads((root / "world.json").read_text())
    horizon = manifest["horizon"]
    size, grid = manifest["cellSizeM"], manifest["heightGridSize"]
    step = size / (grid - 1)
    vertices = horizon["vertices"]
    assert horizon["pageCells"] == 4
    coords = {(round(x / step), round(z / step)) for x, z in vertices}
    for t in range(grid):
        assert {(0, t), (grid - 1, t), (t, 0), (t, grid - 1)} <= coords
    cells = {(c["x"], c["z"]): c for c in manifest["cells"]}
    checked = set()
    crowns = 0
    for page in horizon["pages"]:
        x, z = page["x"], page["z"]
        mask = sum(1 << (tx % 4 + 4 * (tz % 4)) for tx, tz in cells if (tx // 4, tz // 4) == (x, z))
        output = subprocess.check_output([exe, str(x), str(z), str(len(vertices)), str(size),
                                          str(mask), root / page["data"]], text=True)
        for row in output.splitlines():
            tx_s, tz_s, count_s, heights = row.split()
            tx, tz, count = int(tx_s), int(tz_s), int(count_s)
            key = tx, tz
            assert key not in checked
            checked.add(key)
            crowns += count
            data = (root / cells[key]["height"]).read_bytes()
            expected = bytearray()
            for vx, vz in vertices:
                sx, sz = round(vx / step), round(vz / step)
                assert sx * step == vx and sz * step == vz
                offset = 2 * (sz * grid + sx)
                expected.extend(data[offset:offset + 2])
            assert expected == bytes.fromhex(heights), key
    assert checked == set(cells)
    print(f"{root}: {len(horizon['pages'])} pages, {len(checked)} children, "
          f"{crowns} crowns, {len(checked) * len(vertices)} matching height samples")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("usage: python3 check-horizon.py PACK_DIR [PACK_DIR ...]")
    with tempfile.TemporaryDirectory() as tmp:
        binary = Path(tmp) / "horizon-test"
        subprocess.run(["c++", "-std=c++17", str(Path(__file__).with_name("horizon.cpp")), "-o", binary], check=True)
        subprocess.run([binary], check=True)
        for name in sys.argv[1:]:
            verify(Path(name), binary)
