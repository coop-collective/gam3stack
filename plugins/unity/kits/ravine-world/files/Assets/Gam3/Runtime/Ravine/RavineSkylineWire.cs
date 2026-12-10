using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Gam3.Ravine
{
    internal static class RavineSkylineWire
    {
        internal const int PageSizeM = 512;
        private const uint TerrainMagic = 0x31533347, CanopyMagic = 0x32533347;
        private const int MaxVertices = 2048, MaxIndices = 8192;

        internal readonly struct Vertex
        {
            internal readonly ushort X, Z, Height;

            internal Vertex(ushort x, ushort z, ushort height)
            {
                X = x;
                Z = z;
                Height = height;
            }
        }

        internal readonly struct Stand
        {
            internal readonly float X, Y, Z, Yaw, Width, Height;

            internal Stand(BinaryReader reader)
            {
                X = reader.ReadSingle();
                Y = reader.ReadSingle();
                Z = reader.ReadSingle();
                Yaw = reader.ReadSingle();
                Width = reader.ReadSingle();
                Height = reader.ReadSingle();
            }
        }

        internal sealed class Page
        {
            internal int X, Z;
            internal Vertex[] Vertices;
            internal int[] Indices;
            internal Stand[] Stands;
        }

        internal static string ParsePath(string json, string directory)
        {
            using var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(json), XmlDictionaryReaderQuotas.Max);
            reader.MoveToContent();
            reader.ReadStartElement();
            string path = null;
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                if (reader.LocalName == "skyline")
                {
                    if (path != null || reader.GetAttribute("type") != "object")
                        throw new InvalidDataException("Invalid or duplicate ravine skyline descriptor.");
                    using var subtree = reader.ReadSubtree();
                    XElement entry = XElement.Load(subtree);
                    XElement data = null;
                    foreach (XElement item in entry.Elements("data"))
                    {
                        if (data != null) throw new InvalidDataException("Duplicate ravine skyline data path.");
                        data = item;
                    }
                    if ((string)data?.Attribute("type") != "string")
                        throw new InvalidDataException("Ravine skyline requires a pack-relative data path.");
                    path = RavineWire.Inside(directory, data.Value);
                }
                reader.Skip();
            }
            return path;
        }

        internal static Page[] Read(string path, Dictionary<(int x, int z), (int minX, int minZ, int maxX, int maxZ)> expected,
            float terrainMinM, float terrainMaxM)
        {
            using var stream = File.OpenRead(path);
            using var reader = new BinaryReader(stream);
            uint magic = stream.Length >= 8 ? reader.ReadUInt32() : 0;
            if (expected.Count == 0 || (magic != TerrainMagic && magic != CanopyMagic) ||
                reader.ReadUInt32() != (uint)expected.Count)
                throw new InvalidDataException($"Invalid ravine skyline header in {path}.");

            var pages = new Page[expected.Count];
            var seen = new HashSet<(int x, int z)>();
            for (int page = 0; page < pages.Length; page++)
            {
                if (stream.Length - stream.Position < 12)
                    throw new InvalidDataException($"Truncated ravine skyline page in {path}.");
                int x = reader.ReadInt32(), z = reader.ReadInt32();
                int vertexCount = reader.ReadUInt16(), indexCount = reader.ReadUInt16();
                if (!expected.TryGetValue((x, z), out var extent) || !seen.Add((x, z)) ||
                    vertexCount < 3 || vertexCount > MaxVertices || indexCount < 3 || indexCount > MaxIndices ||
                    indexCount % 3 != 0 || stream.Length - stream.Position < vertexCount * 6L + indexCount * 2L)
                    throw new InvalidDataException($"Invalid ravine skyline page {x},{z} in {path}.");
                var vertices = new Vertex[vertexCount];
                for (int i = 0; i < vertexCount; i++)
                {
                    ushort localX = reader.ReadUInt16(), localZ = reader.ReadUInt16(), height = reader.ReadUInt16();
                    if (localX < extent.minX || localX > extent.maxX || localZ < extent.minZ || localZ > extent.maxZ ||
                        ((localX | localZ) & 1) != 0)
                        throw new InvalidDataException($"Out-of-range ravine skyline coordinates for {x},{z} in {path}.");
                    vertices[i] = new Vertex(localX, localZ, height);
                }
                var indices = new int[indexCount];
                for (int i = 0; i < indexCount; i += 3)
                {
                    int ia = reader.ReadUInt16(), ib = reader.ReadUInt16(), ic = reader.ReadUInt16();
                    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount)
                        throw new InvalidDataException($"Out-of-range ravine skyline index for {x},{z} in {path}.");
                    Vertex a = vertices[ia], b = vertices[ib], c = vertices[ic];
                    if ((b.Z - a.Z) * (c.X - a.X) - (b.X - a.X) * (c.Z - a.Z) <= 0)
                        throw new InvalidDataException($"Invalid ravine skyline triangle winding for {x},{z} in {path}.");
                    indices[i] = ia;
                    indices[i + 1] = ib;
                    indices[i + 2] = ic;
                }
                Stand[] stands = null;
                if (magic == CanopyMagic)
                {
                    if (stream.Length - stream.Position < 4)
                        throw new InvalidDataException($"Missing skyline canopy count for {x},{z} in {path}.");
                    uint count = reader.ReadUInt32();
                    if (count > 64 || stream.Length - stream.Position < count * 24L)
                        throw new InvalidDataException($"Invalid skyline canopy count for {x},{z} in {path}.");
                    stands = new Stand[count];
                    ulong occupied = 0;
                    for (int i = 0; i < stands.Length; i++)
                    {
                        var stand = new Stand(reader);
                        if (!(stand.X >= extent.minX && stand.X < extent.maxX && stand.Z >= extent.minZ && stand.Z < extent.maxZ &&
                            stand.Y >= terrainMinM && stand.Y <= terrainMaxM && RavineWire.Finite(stand.Yaw) &&
                            stand.Width > 0 && stand.Width <= 16 && stand.Height > 0 && stand.Height <= 16))
                            throw new InvalidDataException($"Invalid skyline canopy stand for {x},{z} in {path}.");
                        ulong bin = 1UL << ((int)stand.X / 64 + 8 * ((int)stand.Z / 64));
                        if ((occupied & bin) != 0)
                            throw new InvalidDataException($"Repeated skyline canopy bin for {x},{z} in {path}.");
                        occupied |= bin;
                        stands[i] = stand;
                    }
                }
                pages[page] = new Page { X = x, Z = z, Vertices = vertices, Indices = indices, Stands = stands };
            }
            if (stream.Position != stream.Length)
                throw new InvalidDataException($"Trailing bytes in ravine skyline {path}.");
            return pages;
        }
    }
}
