using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    internal static class RavineHorizonMesh
    {
        internal static Mesh Build(RavineHorizonWire.Definition topology, RavineHorizonWire.Child[] children,
            Vector2Int page, float cellSize, float heightRange, out int[,] subMeshRanges, out Bounds[] ranges,
            RavineWaterMesh water = null, int[] waterStarts = null)
        {
            int verticesPerChild = topology.vertices.Length, indicesPerChild = topology.indices.Length;
            var vertices = new Vector3[verticesPerChild * children.Length];
            var normals = new Vector3[vertices.Length];
            var indices = new int[indicesPerChild * children.Length];
            var bounds = new Bounds[children.Length];
            int pageCells = RavineHorizonWire.PageCells;
            for (int child = 0; child < children.Length; child++)
            {
                RavineHorizonWire.Child data = children[child];
                float originX = ((long)data.X - (long)page.x * pageCells) * cellSize;
                float originZ = ((long)data.Z - (long)page.y * pageCells) * cellSize;
                int vertexStart = child * verticesPerChild, indexStart = child * indicesPerChild;
                for (int i = 0; i < verticesPerChild; i++)
                {
                    float[] uv = topology.vertices[i];
                    var position = new Vector3(originX + uv[0], data.Heights[i] / 65535f * heightRange, originZ + uv[1]);
                    vertices[vertexStart + i] = position;
                    if (i == 0) bounds[child] = new Bounds(position, Vector3.zero);
                    else bounds[child].Encapsulate(position);
                }
                for (int i = 0; i < indicesPerChild; i += 3)
                {
                    int a = vertexStart + topology.indices[i], b = vertexStart + topology.indices[i + 1];
                    int c = vertexStart + topology.indices[i + 2];
                    indices[indexStart + i] = a;
                    indices[indexStart + i + 1] = b;
                    indices[indexStart + i + 2] = c;
                    water?.Clip(vertices[a], vertices[b], vertices[c]);
                    Vector3 face = Vector3.Cross(vertices[b] - vertices[a], vertices[c] - vertices[a]);
                    normals[a] += face;
                    normals[b] += face;
                    normals[c] += face;
                }
                if (water != null) waterStarts[child + 1] = water.Count;
            }
            for (int i = 0; i < normals.Length; i++) normals[i].Normalize();

            // Unity requires disjoint index-buffer ranges. Bake aligned groups of 1, 2, 4, 8 or 16 children
            // into separate ranges, sharing vertices. Partial visibility can select groups without uploads.
            var subMeshes = new List<SubMeshDescriptor>();
            var groupIndices = new List<int>(5 * indices.Length);
            var rangeIndices = new int[children.Length, children.Length];
            void AddRange(int first, int length)
            {
                int last = first + length - 1;
                Bounds box = bounds[first];
                for (int child = first + 1; child <= last; child++) box.Encapsulate(bounds[child]);
                rangeIndices[first, last] = subMeshes.Count + 1;
                subMeshes.Add(new SubMeshDescriptor(groupIndices.Count, length * indicesPerChild)
                {
                    bounds = box,
                    firstVertex = first * verticesPerChild,
                    vertexCount = length * verticesPerChild
                });
                for (int i = first * indicesPerChild; i < (last + 1) * indicesPerChild; i++)
                    groupIndices.Add(indices[i]);
            }

            for (int length = 1; length <= children.Length; length *= 2)
                for (int first = 0; first + length <= children.Length; first += length)
                    AddRange(first, length);
            if (rangeIndices[0, children.Length - 1] == 0) AddRange(0, children.Length);
            subMeshRanges = rangeIndices;
            ranges = subMeshes.ConvertAll(subMesh => subMesh.bounds).ToArray();

            var mesh = new Mesh { name = $"Ravine horizon {page.x},{page.y}" };
            try
            {
                mesh.vertices = vertices;
                mesh.normals = normals;
                SetIndices(mesh, vertices.Length, groupIndices);
                mesh.SetSubMeshes(subMeshes, MeshUpdateFlags.DontRecalculateBounds);
                mesh.bounds = ranges[subMeshRanges[0, children.Length - 1] - 1];
                mesh.UploadMeshData(true);
                return mesh;
            }
            catch
            {
                Object.Destroy(mesh);
                throw;
            }
        }

        internal static void SetIndices(Mesh mesh, int vertexCount, List<int> indices)
        {
            if (vertexCount <= ushort.MaxValue)
            {
                var compact = new ushort[indices.Count];
                for (int i = 0; i < compact.Length; i++) compact[i] = (ushort)indices[i];
                mesh.SetIndexBufferParams(compact.Length, IndexFormat.UInt16);
                mesh.SetIndexBufferData(compact, 0, 0, compact.Length);
            }
            else
            {
                mesh.SetIndexBufferParams(indices.Count, IndexFormat.UInt32);
                mesh.SetIndexBufferData(indices, 0, 0, indices.Count);
            }
        }
    }
}
