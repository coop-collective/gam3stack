using System;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        /// <summary>One native Terrain detail layer drawn on fine cells near the view.</summary>
        [Serializable]
        public sealed class GroundDetailLayer
        {
            [Tooltip("Prefab with one MeshFilter and MeshRenderer at its root: ground pivot, metres, instancing material.")]
            public GameObject Prototype;
            [Min(0)] public float DensityPerM2 = 2;
            [Tooltip("Share of DensityPerM2 kept where the pack's ground-cover atlas is empty. 1 ignores the atlas.")]
            [Range(0, 1)] public float CoverFloor = 1;
            [Min(0)] public float MinScale = .85f;
            [Min(0)] public float MaxScale = 1.15f;
        }

        [Tooltip("Optional dense grass, flowers and small plants on fine terrain, using Unity's instanced Terrain details.")]
        public GroundDetailLayer[] GroundDetails = Array.Empty<GroundDetailLayer>();
        [Min(1)] public float GroundDetailDistance = 90;
        [Range(0, 1)] public float GroundDetailDensity = 1;

        // One detail sample per metre and at most this many instances of one layer in it.
        private const int MaxDetailPerSample = 16;
        private DetailPrototype[] detailPrototypes;

        private bool HasGroundDetail => hasGraphics && GroundDetails != null && GroundDetails.Length > 0;

        private DetailPrototype[] DetailPrototypes()
        {
            if (detailPrototypes != null) return detailPrototypes;
            var prototypes = new DetailPrototype[GroundDetails.Length];
            for (int i = 0; i < prototypes.Length; i++)
            {
                GroundDetailLayer layer = GroundDetails[i] ??
                    throw new InvalidOperationException($"Ground detail layer {i} is missing.");
                if (layer.Prototype == null || !(layer.MaxScale >= layer.MinScale) || !(layer.MinScale > 0))
                    throw new InvalidOperationException($"Ground detail layer {i} needs a prototype and a valid scale range.");
                var prototype = new DetailPrototype
                {
                    prototype = layer.Prototype,
                    usePrototypeMesh = true,
                    useInstancing = true,
                    renderMode = DetailRenderMode.VertexLit,
                    minWidth = layer.MinScale,
                    maxWidth = layer.MaxScale,
                    minHeight = layer.MinScale,
                    maxHeight = layer.MaxScale,
                    healthyColor = Color.white,
                    dryColor = Color.white,
                    noiseSpread = .35f,
                };
                if (!prototype.Validate(out string problem))
                    throw new InvalidOperationException($"Ground detail layer {i}: {problem}");
                prototypes[i] = prototype;
            }
            return detailPrototypes = prototypes;
        }

        // Main-thread snapshot of the inputs for one cell's detail counts.
        private sealed class DetailPlan
        {
            public float[] Density, Floor;
            public float Size, Range, Water;
            public bool HasWater;
            public int Resolution;
            public Vector2 PackOrigin;
            public RavineGroundCover Cover;
        }

        private DetailPlan PlanGroundDetail(Vector2 packOrigin)
        {
            if (!HasGroundDetail) return null;
            DetailPrototypes();
            var plan = new DetailPlan
            {
                Density = new float[GroundDetails.Length], Floor = new float[GroundDetails.Length],
                Size = manifest.cellSizeM, Range = manifest.terrainMaxM - manifest.terrainMinM,
                Water = manifest.waterM - manifest.terrainMinM, HasWater = RavineWire.Finite(manifest.waterM),
                Resolution = Mathf.Clamp(Mathf.RoundToInt(manifest.cellSizeM), 32, 4048),
                PackOrigin = packOrigin, Cover = groundCover,
            };
            for (int i = 0; i < GroundDetails.Length; i++)
            {
                plan.Density[i] = GroundDetails[i].DensityPerM2;
                plan.Floor[i] = GroundDetails[i].CoverFloor;
            }
            return plan;
        }

        // Pure math over heights, water and the read-only cover atlas: safe on a worker thread.
        private static int[][,] ComputeGroundDetail(DetailPlan plan, float[,] heights, System.Threading.CancellationToken token)
        {
            int resolution = plan.Resolution, last = heights.GetLength(0) - 1;
            var layers = new int[plan.Density.Length][,];
            for (int i = 0; i < layers.Length; i++) layers[i] = new int[resolution, resolution];
            float step = plan.Size / resolution;
            for (int z = 0; z < resolution; z++)
            {
                token.ThrowIfCancellationRequested();
                for (int x = 0; x < resolution; x++)
                {
                    float u = (x + .5f) / resolution, v = (z + .5f) / resolution;
                    int sx = Mathf.Clamp(Mathf.RoundToInt(u * last), 0, last), sz = Mathf.Clamp(Mathf.RoundToInt(v * last), 0, last);
                    float normalY = RavineSurface.Normal(heights, sx, sz, last, plan.Size, plan.Range).y;
                    float suitable = Mathf.SmoothStep(0, 1, Mathf.InverseLerp(.62f, .86f, normalY));
                    if (suitable <= 0) continue;
                    if (plan.HasWater)
                    {
                        float above = heights[sz, sx] * plan.Range - plan.Water;
                        suitable *= Mathf.SmoothStep(0, 1, Mathf.InverseLerp(.1f, .6f, above));
                        if (suitable <= 0) continue;
                    }
                    double packX = plan.PackOrigin.x + (x + .5) * step, packZ = plan.PackOrigin.y + (z + .5) * step;
                    float cover = plan.Cover != null ? plan.Cover.Sample(packX, packZ) : 1;
                    long worldX = (long)Math.Floor(packX / step), worldZ = (long)Math.Floor(packZ / step);
                    for (int i = 0; i < layers.Length; i++)
                    {
                        float expected = plan.Density[i] * step * step * suitable * (plan.Floor[i] + (1 - plan.Floor[i]) * cover);
                        // A world-position hash dithers the fraction, so counts do not depend on tile load order.
                        int count = (int)Math.Floor(expected + Hash01(worldX, worldZ, i));
                        layers[i][z, x] = Math.Min(count, MaxDetailPerSample);
                    }
                }
            }
            return layers;
        }

        /// <summary>Give a new fine terrain its detail prototypes and the counts a worker computed.</summary>
        private void ApplyGroundDetail(TerrainData data, int[][,] counts)
        {
            if (counts == null || !HasGroundDetail) return;
            data.detailPrototypes = DetailPrototypes();
            data.SetDetailScatterMode(DetailScatterMode.InstanceCountMode);
            data.SetDetailResolution(counts[0].GetLength(0), 32);
            for (int i = 0; i < counts.Length; i++) data.SetDetailLayer(0, 0, i, counts[i]);
        }

        private void ConfigureGroundDetail(Terrain terrain)
        {
            if (!HasGroundDetail) return;
            terrain.detailObjectDistance = GroundDetailDistance;
            terrain.detailObjectDensity = GroundDetailDensity;
        }

        private static float Hash01(long x, long z, int layer)
        {
            unchecked
            {
                ulong h = (ulong)x * 0x9E3779B97F4A7C15UL ^ (ulong)z * 0xC2B2AE3D27D4EB4FUL ^ (ulong)(layer + 1) * 0x165667B19E3779F9UL;
                h ^= h >> 33;
                h *= 0xFF51AFD7ED558CCDUL;
                h ^= h >> 33;
                return (h >> 40) / (float)(1UL << 24);
            }
        }
    }
}
