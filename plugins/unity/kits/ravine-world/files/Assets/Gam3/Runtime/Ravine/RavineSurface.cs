using System.Collections.Generic;
using UnityEngine;

namespace Gam3.Ravine
{
    internal static class RavineSurface
    {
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

        internal static TerrainData BuildFine(float[,] heights, float size, float heightRange, TerrainLayer[] layers)
        {
            int samples = heights.GetLength(0);
            var data = new TerrainData { heightmapResolution = samples, size = new Vector3(size, heightRange, size) };
            try
            {
                data.SetHeights(0, 0, heights);
                if (layers.Length == 0) return data;
                data.terrainLayers = layers;
                const int paintSize = 32;
                data.alphamapResolution = paintSize;
                var paint = new float[paintSize, paintSize, layers.Length];
                int last = samples - 1;
                for (int z = 0; z < paintSize; z++)
                {
                    for (int x = 0; x < paintSize; x++)
                    {
                        int sx = Mathf.RoundToInt(last * ((x + 0.5f) / paintSize));
                        int sz = Mathf.RoundToInt(last * ((z + 0.5f) / paintSize));
                        float slope = 1f - Normal(heights, sx, sz, last, size, heightRange).y;
                        float rock = layers.Length > 1 ? Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.12f, 0.48f, slope)) : 0;
                        float damp = layers.Length > 2 ? (1 - rock) * (1 - Mathf.SmoothStep(0, 1,
                            Mathf.InverseLerp(0.14f, 0.36f, heights[sz, sx]))) : 0;
                        paint[z, x, 0] = 1 - rock - damp;
                        if (layers.Length > 1) paint[z, x, 1] = rock;
                        if (layers.Length > 2) paint[z, x, 2] = damp;
                    }
                }
                data.SetAlphamaps(0, 0, paint);
                return data;
            }
            catch
            {
                Object.Destroy(data);
                throw;
            }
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
