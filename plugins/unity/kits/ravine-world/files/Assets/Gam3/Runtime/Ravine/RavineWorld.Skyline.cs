using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public PaletteEntry SkylineCanopy;
        public bool HasSkylineCanopy { get; private set; }
        public int SkylineStandCount { get; private set; }
        public bool HasSkyline => skyline.Count != 0;
        public int SkylinePageCount { get; private set; }

        private const int SkylineMinPageDistance = 2;
        private readonly Dictionary<Vector2Int, (Mesh terrain, DrawBatch canopy, int stands)> skyline =
            new Dictionary<Vector2Int, (Mesh, DrawBatch, int)>();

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
            var pages = RavineSkylineWire.Read(path, extents, manifest.terrainMinM, manifest.terrainMaxM);
            HasSkylineCanopy = pages[0].Stands != null;
            PaletteEntry canopyEntry = SkylineCanopy?.Mesh != null ? SkylineCanopy : Palette[RavineHorizonWire.CrownPalette];
            Matrix4x4? canopyBasis = null;
            foreach (RavineSkylineWire.Page page in pages)
            {
                int count = page.Stands?.Length ?? 0;
                DrawBatch canopy = null;
                if (hasGraphics && count > 0)
                {
                    canopyBasis ??= SkylineCanopyBasis(canopyEntry);
                    canopy = BuildSkylineCanopy(page, canopyEntry, canopyBasis.Value);
                }
                skyline.Add(new Vector2Int(page.X, page.Z), (hasGraphics ? BuildSkylineMesh(page, range) : null, canopy, count));
            }
        }

        private static Matrix4x4 SkylineCanopyBasis(PaletteEntry entry)
        {
            Matrix4x4 basis = entry.MeshToPlacement.m33 == 0 ? Matrix4x4.identity : entry.MeshToPlacement;
            Bounds placed = BuildSubmissionBounds(entry.Mesh.bounds, new[] { basis })[0];
            if (!(placed.size.y > 0) || !RavineWire.Finite(placed.size.y))
                throw new InvalidDataException("Skyline canopy art requires a finite positive mesh height.");
            var root = new Vector3(placed.center.x, placed.min.y, placed.center.z);
            return Matrix4x4.Scale(Vector3.one * (10f / placed.size.y)) * Matrix4x4.Translate(-root) * basis;
        }

        private DrawBatch BuildSkylineCanopy(RavineSkylineWire.Page page, PaletteEntry entry, Matrix4x4 basis)
        {
            var origin = worldOrigin + new Vector3((long)page.X * RavineSkylineWire.PageSizeM, 0,
                (long)page.Z * RavineSkylineWire.PageSizeM);
            var matrices = new Matrix4x4[page.Stands.Length];
            for (int i = 0; i < matrices.Length; i++)
            {
                var stand = page.Stands[i];
                double halfYaw = stand.Yaw * .5;
                var yaw = new Quaternion(0, (float)Math.Sin(halfYaw), 0, (float)Math.Cos(halfYaw));
                matrices[i] = Matrix4x4.TRS(origin + new Vector3(stand.X, stand.Y, stand.Z), yaw,
                    new Vector3(stand.Width, stand.Height, stand.Width)) * basis;
            }
            // A page has at most 64 stands, so the shared instancing helper returns one conservative world bound.
            return new DrawBatch { Entry = entry, Matrices = matrices, Bounds = BuildSubmissionBounds(entry.Mesh.bounds, matrices)[0] };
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
            SkylinePageCount = SkylineStandCount = 0;
            if (!HasSkyline || !center.HasValue || !index.ContainsKey(center.Value)) return;
            Vector2Int focus = HorizonPageKey(center.Value);
            foreach (var pair in skyline)
            {
                Vector2Int key = pair.Key;
                if (Distance(focus, key) < SkylineMinPageDistance || SkylineClaimed(key)) continue;
                SkylinePageCount++;
                SkylineStandCount += pair.Value.stands;
                if (!hasGraphics) continue;
                var origin = worldOrigin + new Vector3((long)key.x * RavineSkylineWire.PageSizeM, manifest.terrainMinM,
                    (long)key.y * RavineSkylineWire.PageSizeM);
                Mesh terrain = pair.Value.terrain;
                DrawDistantTerrain(terrain, 0, terrain.bounds, origin);
                DrawBatch canopy = pair.Value.canopy;
                if (canopy != null)
                    DrawInstanceRange(canopy.Entry, canopy.Matrices, canopy.Bounds, 0, canopy.Matrices.Length, false, false);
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
            foreach (var page in skyline.Values)
                if (page.terrain != null) Destroy(page.terrain);
            HasSkylineCanopy = false;
            skyline.Clear();
            SkylinePageCount = SkylineStandCount = 0;
        }
    }
}
