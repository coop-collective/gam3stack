using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public bool HasSkyline => skyline.Count != 0;
        public int SkylinePageCount { get; private set; }

        private const int SkylineMinPageDistance = 2;
        private readonly Dictionary<Vector2Int, Mesh> skyline = new Dictionary<Vector2Int, Mesh>();

        private void ConfigureSkyline(string json, string directory)
        {
            string path = RavineSkylineWire.ParsePath(json, directory);
            if (path == null) return;
            const int cellSize = RavineSkylineWire.PageSizeM / RavineHorizonWire.PageCells;
            if (!HasHorizon || manifest.cellSizeM != cellSize)
                throw new InvalidDataException("Ravine skyline requires horizon pages with 128 m cells.");

            var extents = new Dictionary<(int x, int z), (int minX, int minZ, int maxX, int maxZ)>();
            foreach (var pair in horizonIndex)
            {
                Vector2Int key = pair.Key;
                int minX = RavineSkylineWire.PageSizeM, minZ = minX, maxX = 0, maxZ = 0;
                foreach (var child in pair.Value.Children)
                {
                    int x = (int)((long)child.x - (long)key.x * RavineHorizonWire.PageCells) * cellSize;
                    int z = (int)((long)child.z - (long)key.y * RavineHorizonWire.PageCells) * cellSize;
                    minX = Math.Min(minX, x);
                    minZ = Math.Min(minZ, z);
                    maxX = Math.Max(maxX, x + cellSize);
                    maxZ = Math.Max(maxZ, z + cellSize);
                }
                extents.Add((key.x, key.y), (minX, minZ, maxX, maxZ));
            }

            float range = manifest.terrainMaxM - manifest.terrainMinM;
            foreach (RavineSkylineWire.Page page in RavineSkylineWire.Read(path, extents))
                skyline.Add(new Vector2Int(page.X, page.Z), hasGraphics ? BuildSkylineMesh(page, range) : null);
        }

        private static Mesh BuildSkylineMesh(RavineSkylineWire.Page page, float range)
        {
            var positions = new Vector3[page.Vertices.Length];
            for (int i = 0; i < positions.Length; i++)
            {
                RavineSkylineWire.Vertex vertex = page.Vertices[i];
                positions[i] = new Vector3(vertex.X, vertex.Height / 65535f * range, vertex.Z);
            }
            var mesh = new Mesh { name = $"Ravine skyline {page.X},{page.Z}" };
            try
            {
                mesh.vertices = positions;
                mesh.SetTriangles(page.Indices, 0);
                mesh.RecalculateNormals();
                mesh.UploadMeshData(true);
                return mesh;
            }
            catch
            {
                Destroy(mesh);
                throw;
            }
        }

        private void SubmitSkyline()
        {
            SkylinePageCount = 0;
            if (!HasSkyline || !center.HasValue || !index.ContainsKey(center.Value)) return;
            Vector2Int focus = HorizonPageKey(center.Value);
            foreach (var pair in skyline)
            {
                Vector2Int key = pair.Key;
                if (Distance(focus, key) < SkylineMinPageDistance || SkylineClaimed(key)) continue;
                SkylinePageCount++;
                if (!hasGraphics) continue;
                var origin = worldOrigin + new Vector3((long)key.x * RavineSkylineWire.PageSizeM, manifest.terrainMinM,
                    (long)key.y * RavineSkylineWire.PageSizeM);
                DrawDistantTerrain(pair.Value, 0, pair.Value.bounds, origin);
            }
        }

        private bool SkylineClaimed(Vector2Int key)
        {
            if (residentHorizon.TryGetValue(key, out HorizonPage page) && page.Surface != null) return true;
            foreach (var child in horizonIndex[key].Children)
                if (CoveredByNearerTile(new Vector2Int(child.x, child.z))) return true;
            return false;
        }

        private void DisableSkyline()
        {
            foreach (Mesh mesh in skyline.Values)
                if (mesh != null) Destroy(mesh);
            skyline.Clear();
            SkylinePageCount = 0;
        }
    }
}
