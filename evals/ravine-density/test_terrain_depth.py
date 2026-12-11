"""End-to-end controls for the fixed-camera depth evaluator."""
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest

CLI = Path(__file__).resolve().parents[2] / "skills/vast-world-generation/scripts/measure-ravine-depth.py"


class TerrainDepthTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.pose = {"name": "Across the ridges", "eye": [0, 100, 0], "target": [0, 100, 768]}

    def make_pack(self, name, layered, incline=1):
        pack = self.root / name
        pack.mkdir()
        cells = []
        for z in range(8):
            heights = []
            for row in range(65):
                distance = z * 128 + row * 2
                metres = max(0, 100 - incline * abs(distance - 192),
                             245 - incline * abs(distance - 768)) if layered else 0
                heights.extend([round(metres * 65535 / 256)] * 65)
            # This control is translationally invariant across X.
            filename = f"strip {z}.r16"
            (pack / filename).write_bytes(struct.pack("<4225H", *heights))
            cells.extend({"x": x, "z": z, "height": filename} for x in range(-6, 6))
        world = {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
                 "terrainMinM": 0, "terrainMaxM": 256, "cells": cells, "views": [self.pose]}
        (pack / "world.json").write_text(json.dumps(world))
        return pack

    def invoke(self, pack, *args):
        return subprocess.run([sys.executable, str(CLI), str(pack), *map(str, args)],
                              text=True, capture_output=True)

    def test_flat_and_layered_geometry(self):
        flat = self.make_pack("flat", False)
        ridges = self.make_pack("ridges", True)
        named = self.root / "cameras.json"
        named.write_text(json.dumps({"ridge": self.pose}))
        for pack, name, camera_args in [
            (flat, self.pose["name"], ["--views-from", flat / "world.json"]),
            (ridges, "ridge", ["--cameras", named]),
        ]:
            with self.subTest(pack=pack.name):
                out = self.root / f"report-{pack.name}"
                run = self.invoke(pack, *camera_args, "--view", name, "--output", out)
                self.assertEqual(run.returncode, 0, run.stderr)
                metrics = json.loads((out / "metrics.json").read_text())["results"][name]
                self.assertEqual((out / metrics["image"]).read_bytes()[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(metrics["visibleSkylineColumnsPct"], 100)
                for band in metrics["terrainByDepth"]:
                    self.assertEqual(band["pixelsBelowLowGrade"], band["terrainPixels"])
                    self.assertEqual(band["pixelsAtOrAboveHighGrade"], 0)
                if pack == flat:
                    self.assertEqual(metrics["columnsWithCrestPct"], 0)
                    self.assertIsNone(metrics["medianFirstNearDepthM"])
                else:
                    self.assertEqual(metrics["columnsWithCrestPct"], 100)
                    self.assertEqual(metrics["columnsWith2CrestsPct"], 0)
                    self.assertAlmostEqual(metrics["medianFirstNearDepthM"], 192, delta=2)
                    self.assertAlmostEqual(metrics["medianFirstFarDepthM"], 623, delta=2)
                    self.assertAlmostEqual(metrics["medianSkyToFirstCrestPx"], 73, delta=2)

    def test_visible_triangles_report_steep_ground_by_depth(self):
        pack = self.make_pack("steep", True, incline=3)
        out = self.root / "grade"
        run = self.invoke(pack, "--views-from", pack / "world.json", "--view", self.pose["name"], "--output", out)
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads((out / "metrics.json").read_text())
        self.assertEqual(report["gradeThresholds"], {"lowMPerM": 1.28, "highMPerM": 2.01})
        bands = report["results"][self.pose["name"]]["terrainByDepth"]
        self.assertGreater(bands[0]["pixelsAtOrAboveHighGrade"], 0)
        self.assertGreater(bands[2]["pixelsAtOrAboveHighGrade"], 0)
        # Both steep faces occlude the flat floor from this horizontal camera.
        terrain_pixels = sum(band["terrainPixels"] for band in bands)
        self.assertLess(terrain_pixels, 640 * 400)
        self.assertEqual(sum(band["pixelsAtOrAboveHighGrade"] for band in bands), terrain_pixels)
        for band in bands[3:]:
            self.assertEqual(band["terrainPixels"], 0)

    def test_render_calibration_uses_the_requested_frame_size(self):
        pack = self.make_pack("calibration", True)
        camera = self.root / "camera.json"
        camera.write_text(json.dumps({"ridge": {**self.pose, "size": [768, 432]}}))
        out = self.root / "matched"
        options = ["--cameras", camera, "--view", "ridge", "--output", out]
        mismatch = self.invoke(pack, *options)
        self.assertNotEqual(mismatch.returncode, 0)
        self.assertIn("640 x 400", mismatch.stderr)
        bad_size = self.invoke(pack, *options, "--size", "768x0")
        self.assertNotEqual(bad_size.returncode, 0)
        self.assertIn("each dimension from 1 to 4096", bad_size.stderr)
        matched = self.invoke(pack, *options, "--size", "768x432")
        self.assertEqual(matched.returncode, 0, matched.stderr)
        report = json.loads((out / "metrics.json").read_text())
        self.assertEqual(report["size"], [768, 432])
        result = report["results"]["ridge"]
        self.assertEqual(struct.unpack(">II", (out / result["image"]).read_bytes()[16:24]), (768, 432))
        self.assertEqual(result["visibleSkylineColumnsPct"], 100)
        self.assertAlmostEqual(result["medianFirstNearDepthM"], 192, delta=2)

    def test_invalid_inputs(self):
        pack = self.make_pack("input", False)
        manifest = pack / "world.json"
        original = manifest.read_text()
        out = self.root / "report"
        def invoke():
            return self.invoke(pack, "--views-from", manifest, "--view", self.pose["name"], "--output", out)

        for field, bad, error in [
            ("cellSizeM", 256, "128 m"), ("heightGridSize", 64, "65 x 65"),
            ("views", [{**self.pose, "target": [0, 150, 0]}], "world up"),
            ("views", [{**self.pose, "size": "800x600"}], "dimensions"),
        ]:
            with self.subTest(field=field, error=error):
                world = json.loads(original)
                world[field] = bad
                manifest.write_text(json.dumps(world))
                run = invoke()
                self.assertNotEqual(run.returncode, 0)
                self.assertIn(error, run.stderr)
        manifest.write_text(original)
        tile = pack / "strip 0.r16"
        tile.write_bytes(b"\0" * 10)
        self.assertIn("8450 R16 bytes", invoke().stderr)
        outside = self.root / "outside"
        outside.write_bytes(b"\0" * 8450)
        world = json.loads(original)
        world["cells"][0]["height"] = "../outside"
        manifest.write_text(json.dumps(world))
        self.assertIn("outside pack", invoke().stderr)
        self.assertFalse((out / "metrics.json").exists())


if __name__ == "__main__":
    unittest.main()
