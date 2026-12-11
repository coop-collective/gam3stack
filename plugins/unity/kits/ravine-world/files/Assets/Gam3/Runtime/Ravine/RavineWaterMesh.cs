using System;
using System.Collections.Generic;
using System.Threading;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    internal sealed class RavineWaterMesh
    {
        private const float SurfaceOffset = .015f;
        private readonly float level;
        private readonly List<Vector3> vertices = new List<Vector3>();

        internal int Count => vertices.Count;

        internal RavineWaterMesh(float level) => this.level = level;

        internal Bounds BoundsOf(int first, int end)
        {
            var bounds = new Bounds(Surface(vertices[first]), Vector3.zero);
            for (int i = first + 1; i < end; i++) bounds.Encapsulate(Surface(vertices[i]));
            return bounds;
        }

        private Vector3 Surface(Vector3 point) => new Vector3(point.x, level + SurfaceOffset, point.z);

        internal void Clip(Vector3 a, Vector3 b, Vector3 c)
        {
            if (a.y >= level && b.y >= level && c.y >= level) return;

            Span<Vector3> wet = stackalloc Vector3[4];
            int count = 0;
            ClipEdge(a, b, wet, ref count);
            ClipEdge(b, c, wet, ref count);
            ClipEdge(c, a, wet, ref count);
            for (int i = 1; i + 1 < count; i++)
            {
                vertices.Add(wet[0]);
                vertices.Add(wet[i]);
                vertices.Add(wet[i + 1]);
            }
        }

        private void ClipEdge(Vector3 start, Vector3 end, Span<Vector3> wet, ref int count)
        {
            bool startWet = start.y <= level, endWet = end.y <= level;
            if (startWet) wet[count++] = start;
            if (startWet == endWet) return;

            // Interpolate shared shoreline edges in the same low-to-high order in every tile.
            Vector3 low = startWet ? start : end, high = startWet ? end : start;
            if (low.y == level) return;
            double fraction = ((double)level - low.y) / ((double)high.y - low.y);
            wet[count++] = new Vector3((float)(low.x + (high.x - low.x) * fraction), level,
                (float)(low.z + (high.z - low.z) * fraction));
        }

        internal static RavineWaterMesh ClipHeightfield(float[,] heights, float size, float heightRange, float level,
            CancellationToken token)
        {
            if (level <= 0) return null;
            var water = new RavineWaterMesh(level);
            int last = heights.GetLength(0) - 1;
            float step = size / last;
            for (int z = 0; z < last; z++)
            {
                token.ThrowIfCancellationRequested();
                for (int x = 0; x < last; x++)
                {
                    float a = heights[z, x] * heightRange, b = heights[z, x + 1] * heightRange;
                    float c = heights[z + 1, x] * heightRange, d = heights[z + 1, x + 1] * heightRange;
                    if (a >= level && b >= level && c >= level && d >= level) continue;
                    var start = new Vector3(x * step, a, z * step);
                    var east = new Vector3((x + 1) * step, b, z * step);
                    var north = new Vector3(x * step, c, (z + 1) * step);
                    var opposite = new Vector3((x + 1) * step, d, (z + 1) * step);
                    water.Clip(start, north, east);
                    water.Clip(north, opposite, east);
                }
            }
            return water.Count == 0 ? null : water;
        }

        internal Mesh Build(string name, Vector2 uvOffset, Vector2 uvScale, List<int> indices = null,
            List<SubMeshDescriptor> groups = null)
        {
            if (Count == 0) return null;
            var positions = new Vector3[Count];
            var uv = new Vector2[Count];
            var depth = new Vector2[Count];
            var normals = new Vector3[Count];
            var tangents = new Vector4[Count];
            for (int i = 0; i < Count; i++)
            {
                Vector3 point = vertices[i];
                positions[i] = Surface(point);
                uv[i] = uvOffset + new Vector2(point.x * uvScale.x, point.z * uvScale.y);
                depth[i] = new Vector2(level - point.y, 0);
                normals[i] = Vector3.up;
                tangents[i] = new Vector4(1, 0, 0, -1);
            }
            if (indices == null)
            {
                indices = new List<int>(Count);
                for (int i = 0; i < Count; i++) indices.Add(i);
            }

            var mesh = new Mesh { name = name };
            try
            {
                Bounds bounds = BoundsOf(0, Count);
                mesh.vertices = positions;
                mesh.uv = uv;
                mesh.uv2 = depth;
                mesh.normals = normals;
                mesh.tangents = tangents;
                RavineHorizonMesh.SetIndices(mesh, Count, indices);
                if (groups == null)
                    mesh.SetSubMesh(0, new SubMeshDescriptor(0, Count) { bounds = bounds, vertexCount = Count },
                        MeshUpdateFlags.DontRecalculateBounds);
                else mesh.SetSubMeshes(groups, MeshUpdateFlags.DontRecalculateBounds);
                mesh.bounds = bounds;
                mesh.UploadMeshData(true);
                return mesh;
            }
            catch
            {
                UnityEngine.Object.Destroy(mesh);
                throw;
            }
        }
    }
}
