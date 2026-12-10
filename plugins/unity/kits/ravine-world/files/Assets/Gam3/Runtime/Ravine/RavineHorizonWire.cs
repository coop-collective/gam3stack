using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using UnityEngine.Scripting;

namespace Gam3.Ravine
{
    internal static class RavineHorizonWire
    {
        internal const int PageCells = 4;
        internal const int CrownPalette = 6;
        private const uint Magic = 0x31483347;

        [DataContract, Preserve]
        private sealed class Root
        {
            [DataMember, Preserve] public Definition horizon = null;
        }

        [DataContract, Preserve]
        internal sealed class Definition
        {
            [DataMember, Preserve] public int pageCells = 0;
            [DataMember, Preserve] public float[][] vertices = null;
            [DataMember, Preserve] public int[] indices = null;
            [DataMember, Preserve] public Page[] pages = null;
        }

        [DataContract, Preserve]
        internal sealed class Page
        {
            [DataMember, Preserve] public int x = 0;
            [DataMember, Preserve] public int z = 0;
            [DataMember, Preserve] public string data = null;
        }

        internal sealed class Child
        {
            internal int X, Z;
            internal ushort[] Heights;
            internal RavineWire.Instance[] Crowns;
        }

        internal static int PageAxis(int cell) => cell >= 0 ? cell / PageCells : (cell + 1) / PageCells - 1;

        internal static Definition Parse(string json, float size)
        {
            // Unity JsonUtility skips the optional object in the base manifest. Its serializer does not support
            // the shared wire format's nested vertex arrays, so only horizon metadata uses DataContract JSON.
            using var input = new MemoryStream(Encoding.UTF8.GetBytes(json), false);
            var serializer = new DataContractJsonSerializer(typeof(Root));
            var result = ((Root)serializer.ReadObject(input))?.horizon;
            if (result == null) return null;
            if (result.pageCells != PageCells || result.pages == null || result.pages.Length == 0 ||
                result.vertices == null || result.vertices.Length < 3 || result.vertices.Length > 4096 ||
                result.indices == null || result.indices.Length == 0 || result.indices.Length > 24576 ||
                result.indices.Length % 3 != 0)
                throw new InvalidDataException("Ravine horizon has an invalid topology or page list.");
            foreach (float[] vertex in result.vertices)
            {
                if (vertex == null || vertex.Length != 2 || !RavineWire.Finite(vertex[0]) || !RavineWire.Finite(vertex[1]) ||
                    vertex[0] < 0 || vertex[0] > size || vertex[1] < 0 || vertex[1] > size)
                    throw new InvalidDataException("Ravine horizon has an invalid vertex.");
            }
            foreach (int index in result.indices)
                if (index < 0 || index >= result.vertices.Length)
                    throw new InvalidDataException("Ravine horizon has an out-of-range terrain index.");
            return result;
        }

        internal static Child[] ReadPage(string path, HashSet<(int x, int z)> expected, int vertices, float cellSize,
            int crownLimit, CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            using var file = File.OpenRead(path);
            using var reader = new BinaryReader(file);
            if (reader.ReadUInt32() != Magic || reader.ReadUInt32() != expected.Count)
                throw new InvalidDataException($"Invalid horizon page header in {path}.");
            var children = new Child[expected.Count];
            var seen = new HashSet<(int x, int z)>();
            int crowns = 0;
            for (int i = 0; i < children.Length; i++)
            {
                cancellation.ThrowIfCancellationRequested();
                int x = reader.ReadInt32(), z = reader.ReadInt32();
                uint count = reader.ReadUInt32();
                if (!expected.Contains((x, z)) || !seen.Add((x, z)) || count > crownLimit - crowns ||
                    2L * vertices + (long)RavineWire.RecordBytes * count > file.Length - file.Position)
                    throw new InvalidDataException($"Invalid child or over-budget crown data in {path}.");
                crowns += (int)count;
                var heights = new ushort[vertices];
                for (int vertex = 0; vertex < heights.Length; vertex++) heights[vertex] = reader.ReadUInt16();
                children[i] = new Child { X = x, Z = z, Heights = heights,
                    Crowns = RavineWire.ReadInstances(reader, (int)count, cellSize, path, cancellation, CrownPalette) };
            }
            if (file.Position != file.Length) throw new InvalidDataException($"Trailing bytes in horizon page {path}.");
            return children;
        }
    }
}
