using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public Material WaterMaterial;

        private bool streamWater;
        private float waterLevel;
        private Vector2 waterUvMin, waterUvScale;

        private void ConfigureWater()
        {
            waterLevel = manifest.waterM - manifest.terrainMinM;
            streamWater = WaterMaterial != null && RavineWire.Finite(waterLevel) && waterLevel > 0;
            if (!streamWater) return;

            int minX = int.MaxValue, minZ = int.MaxValue, maxX = int.MinValue, maxZ = int.MinValue;
            foreach (Vector2Int key in index.Keys)
            {
                minX = Math.Min(minX, key.x); minZ = Math.Min(minZ, key.y);
                maxX = Math.Max(maxX, key.x); maxZ = Math.Max(maxZ, key.y);
            }
            float size = manifest.cellSizeM;
            waterUvMin = new Vector2(minX * size, minZ * size);
            waterUvScale = new Vector2(1f / (((long)maxX - minX + 1) * size),
                1f / (((long)maxZ - minZ + 1) * size));
        }

        private Vector2 WaterUvOffset(Vector2Int key, int span = 1)
        {
            float size = manifest.cellSizeM;
            return Vector2.Scale(new Vector2((long)key.x * span * size, (long)key.y * span * size) - waterUvMin,
                waterUvScale);
        }

        private Mesh BuildCellWater(Cell cell, RavineWaterMesh water, string tier) =>
            water?.Build($"Ravine {tier} water {cell.Key.x},{cell.Key.y}", WaterUvOffset(cell.Key), waterUvScale);

        private void BuildHorizonWater(HorizonPage page, RavineWaterMesh water, int[] starts)
        {
            if (water == null || water.Count == 0) return;

            var groups = new List<SubMeshDescriptor>();
            var indices = new List<int>();
            var waterGroups = new int[page.Ranges.Length];
            for (int first = 0; first < page.Children.Length; first++)
            {
                for (int last = first; last < page.Children.Length; last++)
                {
                    int terrainGroup = page.SubMeshRanges[first, last] - 1;
                    int from = starts[first], to = starts[last + 1];
                    if (terrainGroup < 0 || from == to) continue;
                    waterGroups[terrainGroup] = groups.Count + 1;
                    groups.Add(new SubMeshDescriptor(indices.Count, to - from)
                    {
                        bounds = water.BoundsOf(from, to), firstVertex = from, vertexCount = to - from
                    });
                    for (int i = from; i < to; i++) indices.Add(i);
                }
            }
            page.WaterRanges = groups.ConvertAll(group => group.bounds).ToArray();
            page.Water = water.Build($"Ravine horizon water {page.Key.x},{page.Key.y}",
                WaterUvOffset(page.Key, RavineHorizonWire.PageCells), waterUvScale, indices, groups);
            page.WaterGroups = waterGroups;
        }

        private void DrawWater(Mesh mesh, Vector3 origin, int group = 0, Bounds? groupBounds = null)
        {
            if (mesh == null || WaterMaterial == null) return;
            Bounds bounds = groupBounds ?? mesh.bounds;
            bounds.center += origin;
            var material = new RenderParams(WaterMaterial) { layer = gameObject.layer, worldBounds = bounds,
                receiveShadows = true, shadowCastingMode = ShadowCastingMode.Off };
            Graphics.RenderMesh(material, mesh, group, Matrix4x4.Translate(origin));
        }
    }
}
