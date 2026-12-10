using System.Collections.Generic;
using UnityEngine;

namespace Gam3.Ravine
{
    internal static class RavineSurface
    {
        private const int PaintSize = 64;

        internal static Mesh BuildProxy(float[,] heights, float size, float heightRange)
        {
            int last = heights.GetLength(0) - 1;
            int stride = Mathf.Max(2, last / 16);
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
            for (int z = 0; z < last; z += stride)
            {
                for (int x = 0; x < last; x += stride)
                {
                    if (x > 0 && z > 0 && x + stride < last && z + stride < last)
                    {
                        int a = Vertex(x, z), b = Vertex(x, z + stride);
                        int c = Vertex(x + stride, z + stride), d = Vertex(x + stride, z);
                        triangles.Add(a); triangles.Add(b); triangles.Add(d);
                        triangles.Add(b); triangles.Add(c); triangles.Add(d);
                        continue;
                    }

                    // Preserve all edge samples so neighboring fine and proxy tiles share positions.
                    boundary.Clear();
                    for (int step = 0; step < stride; step += x == 0 ? 1 : stride)
                        boundary.Add(Vertex(x, z + step));
                    for (int step = 0; step < stride; step += z + stride == last ? 1 : stride)
                        boundary.Add(Vertex(x + step, z + stride));
                    for (int step = 0; step < stride; step += x + stride == last ? 1 : stride)
                        boundary.Add(Vertex(x + stride, z + stride - step));
                    for (int step = 0; step < stride; step += z == 0 ? 1 : stride)
                        boundary.Add(Vertex(x + stride - step, z));
                    int center = Vertex(x + stride / 2, z + stride / 2);
                    for (int i = 0; i < boundary.Count; i++)
                    {
                        triangles.Add(center);
                        triangles.Add(boundary[i]);
                        triangles.Add(boundary[(i + 1) % boundary.Count]);
                    }
                }
            }

            var mesh = new Mesh { name = "Ravine terrain proxy" };
            mesh.SetVertices(vertices);
            mesh.SetUVs(0, texcoords);
            mesh.SetNormals(normals);
            mesh.SetTriangles(triangles, 0);
            mesh.UploadMeshData(true);
            return mesh;
        }

        internal static TerrainData BuildFine(float[,] heights, float size, float heightRange, TerrainLayer[] layers, Vector2 dampBand)
        {
            int samples = heights.GetLength(0);
            var data = new TerrainData { heightmapResolution = samples, size = new Vector3(size, heightRange, size) };
            try
            {
                data.SetHeights(0, 0, heights);
                if (layers.Length == 0) return data;
                data.terrainLayers = layers;
                data.alphamapResolution = PaintSize;
                data.SetAlphamaps(0, 0, Paint(heights, size, heightRange, layers.Length, dampBand));
                return data;
            }
            catch
            {
                Object.Destroy(data);
                throw;
            }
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

        static float[,,] Paint(float[,] heights, float size, float heightRange, int layers, Vector2 dampBand)
        {
            var paint = new float[PaintSize, PaintSize, layers];
            int last = heights.GetLength(0) - 1;
            for (int z = 0; z < PaintSize; z++)
            {
                for (int x = 0; x < PaintSize; x++)
                {
                    int sx = Mathf.RoundToInt(last * (x / (float)(PaintSize - 1)));
                    int sz = Mathf.RoundToInt(last * (z / (float)(PaintSize - 1)));
                    float slope = 1f - Normal(heights, sx, sz, last, size, heightRange).y;
                    float rock = layers > 1 ? Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.12f, 0.48f, slope)) : 0;
                    float damp = layers > 2 ? (1 - rock) * (1 - Mathf.SmoothStep(0, 1,
                        Mathf.InverseLerp(dampBand.x, dampBand.y, heights[sz, sx]))) : 0;
                    paint[z, x, 0] = 1 - rock - damp;
                    if (layers > 1) paint[z, x, 1] = rock;
                    if (layers > 2) paint[z, x, 2] = damp;
                }
            }
            return paint;
        }

        static Vector3 Normal(float[,] heights, int x, int z, int last, float size, float range)
        {
            int left = Mathf.Max(0, x - 1), right = Mathf.Min(last, x + 1);
            int down = Mathf.Max(0, z - 1), up = Mathf.Min(last, z + 1);
            float spacing = size / last;
            return new Vector3((heights[z, left] - heights[z, right]) * range / ((right - left) * spacing), 1,
                (heights[down, x] - heights[up, x]) * range / ((up - down) * spacing)).normalized;
        }
    }
}
