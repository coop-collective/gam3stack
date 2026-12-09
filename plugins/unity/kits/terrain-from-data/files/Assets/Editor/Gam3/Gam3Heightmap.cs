// A heightmap written by Tools/gam3/glsl-studies/cli.mjs generate: JSON sidecar + uint16 LE RAW.
// World units are metres, origin at the JSON origin, +Y up. Sample is bilinear, edges clamped.
using System;
using System.IO;
using UnityEngine;

namespace Gam3
{
    [Serializable]
    public class HeightmapMeta
    {
        public string study;
        public string generator;
        public string file;
        public string raw;
        public int res;
        public float originX, originZ, extent, min, max, sharpen;
    }

    public sealed class Heightmap
    {
        public HeightmapMeta Meta;
        public float[] Metres; // row-major z, x; length res*res, metres

        public static Heightmap Load(string jsonPath)
        {
            if (string.IsNullOrEmpty(jsonPath)) throw new ArgumentException("-gam3Height needs a .json path");
            if (!Path.IsPathRooted(jsonPath)) jsonPath = Path.GetFullPath(jsonPath);
            if (!File.Exists(jsonPath)) throw new FileNotFoundException("height JSON not found: " + jsonPath);
            var meta = JsonUtility.FromJson<HeightmapMeta>(File.ReadAllText(jsonPath));
            if (meta == null || meta.res < 2 || string.IsNullOrEmpty(meta.raw)) throw new InvalidDataException(jsonPath + " is not a glsl-studies height JSON");
            string rawPath = Path.Combine(Path.GetDirectoryName(jsonPath), meta.raw);
            byte[] blob = File.ReadAllBytes(rawPath);
            int n = meta.res;
            if (blob.Length != n * n * 2) throw new InvalidDataException(rawPath + " length " + blob.Length + " != " + (n * n * 2));
            float range = Mathf.Max(1e-6f, meta.max - meta.min);
            var metres = new float[n * n];
            for (int i = 0; i < metres.Length; i++)
            {
                int lo = blob[i * 2] | (blob[i * 2 + 1] << 8);
                metres[i] = meta.min + lo / 65535f * range;
            }
            return new Heightmap { Meta = meta, Metres = metres };
        }

        public float Sample(float x, float z)
        {
            return SampleTile((x - Meta.originX) / Meta.extent, (z - Meta.originZ) / Meta.extent);
        }

        // Position across the tile, from 0 at the first vertex to 1 at the last.
        public float SampleTile(float u, float v)
        {
            int n = Meta.res;
            u *= n - 1;
            v *= n - 1;
            int x0 = Mathf.Clamp(Mathf.FloorToInt(u), 0, n - 1);
            int z0 = Mathf.Clamp(Mathf.FloorToInt(v), 0, n - 1);
            int x1 = Mathf.Min(n - 1, x0 + 1);
            int z1 = Mathf.Min(n - 1, z0 + 1);
            float tx = Mathf.Clamp01(u - x0);
            float tz = Mathf.Clamp01(v - z0);
            float a = Metres[z0 * n + x0], b = Metres[z0 * n + x1];
            float c = Metres[z1 * n + x0], d = Metres[z1 * n + x1];
            return (a * (1f - tx) + b * tx) * (1f - tz) + (c * (1f - tx) + d * tx) * tz;
        }
    }
}
