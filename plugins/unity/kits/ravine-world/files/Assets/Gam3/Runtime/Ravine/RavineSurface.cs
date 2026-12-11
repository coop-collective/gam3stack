using System;
using System.Collections.Generic;
using System.Threading;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Gam3.Ravine
{
    internal static class RavineSurface
    {
        private const int PaintSize = 64;

        private static int ProxyStride(int last) => Math.Max(2, last / 16);

        internal static bool[,] FindShorelinePatches(float[,] heights, float waterHeight, CancellationToken token)
        {
            if (!RavineWire.Finite(waterHeight) || waterHeight < 0 || waterHeight >= 1) return null;
            int last = heights.GetLength(0) - 1;
            int stride = ProxyStride(last), side = last / stride;
            bool[,] patches = null;
            for (int z = 0; z < side; z++)
            {
                token.ThrowIfCancellationRequested();
                for (int x = 0; x < side; x++)
                {
                    int sx = x * stride, sz = z * stride;
                    bool submerged = heights[sz, sx] <= waterHeight;
                    bool crosses = false;
                    for (int dz = 0; dz <= stride && !crosses; dz++)
                        for (int dx = 0; dx <= stride && !crosses; dx++)
                            crosses = (heights[sz + dz, sx + dx] <= waterHeight) != submerged;
                    if (!crosses) continue;
                    if (patches == null) patches = new bool[side, side];
                    patches[z, x] = true;
                }
            }
            return patches;
        }

        internal static bool[,] FindLandmarkPatches(RavineWire.Instance[] placements, int samples, float size)
        {
            int last = samples - 1, side = last / ProxyStride(last);
            double patchSize = (double)size / side;
            int Index(double position) => (int)Math.Max(0, Math.Min(side - 1, Math.Floor(position / patchSize)));
            bool[,] patches = null;
            foreach (var p in placements)
            {
                // Ivy is fitted against the existing medium surface and does not refine it.
                if (p.IvyVine || (p.Palette != 4 && p.Palette != RavineWire.VineSlot)) continue;
                double radius = (p.Palette == 4 ? 3.25 : 0.85) * p.Scale;
                int x0 = Index(p.X - radius), x1 = Index(p.X + radius);
                int z0 = Index(p.Z - radius), z1 = Index(p.Z + radius);
                if (patches == null) patches = new bool[side, side];
                for (int z = z0; z <= z1; z++)
                    for (int x = x0; x <= x1; x++)
                        patches[z, x] = true;
            }
            return patches;
        }

        internal static Mesh BuildProxy(float[,] heights, float size, float heightRange, bool[,] shoreline = null,
            RavineWaterMesh water = null, bool[,] landmarks = null, byte[] refinementSpans = null)
        {
            int last = heights.GetLength(0) - 1;
            int stride = ProxyStride(last), side = last / stride;
            var vertices = new List<Vector3>();
            var texcoords = new List<Vector2>();
            var normals = new List<Vector3>();
            var triangles = new List<int>();
            var indices = new Dictionary<int, int>();

            int Vertex(int x, int z)
            {
                int key = z * (last + 1) + x;
                if (indices.TryGetValue(key, out int existing)) return existing;
                int index = vertices.Count;
                indices.Add(key, index);
                float u = x / (float)last, v = z / (float)last;
                vertices.Add(new Vector3(u * size, heights[z, x] * heightRange, v * size));
                texcoords.Add(new Vector2(u, v));
                normals.Add(Normal(heights, x, z, last, size, heightRange));
                return index;
            }

            var boundary = new List<int>();
            void Patch(int x, int z, int span, int left, int top, int right, int bottom)
            {
                if (left == span && top == span && right == span && bottom == span)
                {
                    int a = Vertex(x, z), b = Vertex(x, z + span);
                    int c = Vertex(x + span, z + span), d = Vertex(x + span, z);
                    triangles.Add(a); triangles.Add(b); triangles.Add(d);
                    triangles.Add(b); triangles.Add(c); triangles.Add(d);
                    return;
                }

                // Use the authored edge samples along the tile border and against a refined neighbor.
                boundary.Clear();
                for (int step = 0; step < span; step += left) boundary.Add(Vertex(x, z + step));
                for (int step = 0; step < span; step += top) boundary.Add(Vertex(x + step, z + span));
                for (int step = 0; step < span; step += right) boundary.Add(Vertex(x + span, z + span - step));
                for (int step = 0; step < span; step += bottom) boundary.Add(Vertex(x + span - step, z));
                int center = Vertex(x + span / 2, z + span / 2);
                for (int i = 0; i < boundary.Count; i++)
                {
                    triangles.Add(center);
                    triangles.Add(boundary[i]);
                    triangles.Add(boundary[(i + 1) % boundary.Count]);
                }
            }

            int Span(int x, int z)
            {
                if (x < 0 || z < 0 || x >= side || z >= side || (landmarks != null && landmarks[z, x])) return 1;
                int span = shoreline != null && shoreline[z, x] ? stride / 2 : stride;
                int relief = refinementSpans == null ? 0 : refinementSpans[z * side + x];
                return relief == 0 ? span : Math.Min(span, relief);
            }
            for (int z = 0; z < side; z++)
            {
                for (int x = 0; x < side; x++)
                {
                    int sx = x * stride, sz = z * stride;
                    int span = Span(x, z);
                    int west = Math.Min(span, Span(x - 1, z)), north = Math.Min(span, Span(x, z + 1));
                    int east = Math.Min(span, Span(x + 1, z)), south = Math.Min(span, Span(x, z - 1));
                    for (int dz = 0; dz < stride; dz += span)
                        for (int dx = 0; dx < stride; dx += span)
                            Patch(sx + dx, sz + dz, span, dx == 0 ? west : span, dz + span == stride ? north : span,
                                dx + span == stride ? east : span, dz == 0 ? south : span);
                }
            }

            if (water != null)
                for (int i = 0; i < triangles.Count; i += 3)
                    water.Clip(vertices[triangles[i]], vertices[triangles[i + 1]], vertices[triangles[i + 2]]);

            var mesh = new Mesh { name = "Ravine terrain proxy" };
            if (vertices.Count > 65535) mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
            mesh.SetVertices(vertices);
            mesh.SetUVs(0, texcoords);
            mesh.SetNormals(normals);
            mesh.SetTriangles(triangles, 0);
            mesh.UploadMeshData(true);
            return mesh;
        }

        internal static TerrainData BuildFine(float[,] heights, float size, float heightRange, TerrainLayer[] layers, Vector2 dampBand,
            RavineGroundCover cover = null, Vector2 packOrigin = default, float waterHeight = float.NaN,
            RavineGroundCover moss = null, TerrainLayer[] mossLayers = null)
        {
            int samples = heights.GetLength(0);
            var data = new TerrainData { heightmapResolution = samples, size = new Vector3(size, heightRange, size) };
            try
            {
                data.SetHeights(0, 0, heights);
                if (layers.Length == 0) return data;
                bool paintMoss = moss != null && mossLayers != null && moss.HasCoverage(packOrigin.x, packOrigin.y,
                    packOrigin.x + (double)size, packOrigin.y + (double)size);
                TerrainLayer[] activeLayers = paintMoss ? mossLayers : layers;
                var paint = Paint(heights, size, heightRange, activeLayers.Length, dampBand, cover, packOrigin, waterHeight,
                    paintMoss ? moss : null);
                if (paintMoss && !HasMossWeights(paint, activeLayers.Length - 1))
                {
                    // A flat tile can pick up atlas texels across its edge without any paintable slope.
                    activeLayers = layers;
                    paint = Paint(heights, size, heightRange, activeLayers.Length, dampBand, cover, packOrigin, waterHeight);
                }
                data.terrainLayers = activeLayers;
                data.alphamapResolution = PaintSize;
                data.SetAlphamaps(0, 0, paint);
                return data;
            }
            catch
            {
                Object.Destroy(data);
                throw;
            }
        }

        static bool HasMossWeights(float[,,] paint, int layer)
        {
            for (int z = 0; z < PaintSize; z++)
                for (int x = 0; x < PaintSize; x++)
                    if (paint[z, x, layer] > 0) return true;
            return false;
        }

        internal static Texture2D BuildProxyControl(float[,] heights, float size, float heightRange, int layers, Vector2 dampBand)
        {
            var paint = Paint(heights, size, heightRange, layers, dampBand);
            var pixels = new Color32[PaintSize * PaintSize];
            for (int z = 0; z < PaintSize; z++)
            {
                for (int x = 0; x < PaintSize; x++)
                {
                    pixels[z * PaintSize + x] = new Color(paint[z, x, 0], layers > 1 ? paint[z, x, 1] : 0,
                        layers > 2 ? paint[z, x, 2] : 0, 1);
                }
            }
            var texture = new Texture2D(PaintSize, PaintSize, TextureFormat.RGBA32, false, true)
            {
                name = "Ravine proxy terrain weights",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };
            texture.SetPixels32(pixels);
            texture.Apply(false, true);
            return texture;
        }

        static float[,,] Paint(float[,] heights, float size, float heightRange, int layers, Vector2 dampBand,
            RavineGroundCover cover = null, Vector2 packOrigin = default, float waterHeight = float.NaN, RavineGroundCover moss = null)
        {
            var paint = new float[PaintSize, PaintSize, layers];
            int last = heights.GetLength(0) - 1;
            int baseLayers = layers - (cover != null ? 1 : 0) - (moss != null ? 1 : 0);
            bool hasWater = RavineWire.Finite(waterHeight);
            for (int z = 0; z < PaintSize; z++)
            {
                for (int x = 0; x < PaintSize; x++)
                {
                    int sx = Mathf.RoundToInt(last * (x / (float)(PaintSize - 1)));
                    int sz = Mathf.RoundToInt(last * (z / (float)(PaintSize - 1)));
                    float normalY = Normal(heights, sx, sz, last, size, heightRange).y;
                    float slope = 1f - normalY;
                    float rock = baseLayers > 1 ? Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.12f, 0.48f, slope)) : 0;
                    float damp = baseLayers > 2 ? (1 - rock) * (1 - Mathf.SmoothStep(0, 1,
                        Mathf.InverseLerp(dampBand.x, dampBand.y, heights[sz, sx]))) : 0;
                    paint[z, x, 0] = 1 - rock - damp;
                    if (baseLayers > 1) paint[z, x, 1] = rock;
                    if (baseLayers > 2) paint[z, x, 2] = damp;
                    if (cover == null && moss == null) continue;
                    double packX = packOrigin.x + x * (double)size / (PaintSize - 1);
                    double packZ = packOrigin.y + z * (double)size / (PaintSize - 1);
                    if (cover != null)
                    {
                        float suitable = Mathf.SmoothStep(0, 1, Mathf.InverseLerp(.30f, .68f, normalY));
                        float dry = hasWater ? Mathf.SmoothStep(0, 1,
                            Mathf.InverseLerp(.04f, .85f, heights[sz, sx] * heightRange - waterHeight)) : 1;
                        float blend = .80f * cover.Sample(packX, packZ) * suitable * dry;
                        for (int i = 0; i < baseLayers; i++) paint[z, x, i] *= 1 - blend;
                        paint[z, x, baseLayers] = blend;
                    }
                    if (moss != null)
                    {
                        float steep = Mathf.SmoothStep(0, 1, Mathf.InverseLerp(.35f, .72f, slope));
                        float blend = .85f * moss.Sample(packX, packZ) * steep;
                        for (int i = 0; i < layers - 1; i++) paint[z, x, i] *= 1 - blend;
                        paint[z, x, layers - 1] = blend;
                    }
                }
            }
            return paint;
        }

        internal static Vector3 Normal(float[,] heights, int x, int z, int last, float size, float range)
        {
            int left = Mathf.Max(0, x - 1), right = Mathf.Min(last, x + 1);
            int down = Mathf.Max(0, z - 1), up = Mathf.Min(last, z + 1);
            float spacing = size / last;
            return new Vector3((heights[z, left] - heights[z, right]) * range / ((right - left) * spacing), 1,
                (heights[down, x] - heights[up, x]) * range / ((up - down) * spacing)).normalized;
        }
    }
}
