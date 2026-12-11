using System;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Xml;

namespace Gam3.Ravine
{
    internal static class RavineWire
    {
        internal const string Format = "gam3-ravine-v1";
        internal const int RecordBytes = 24;
        internal const int PaletteCount = 7;
        internal const int ShrubSlot = 2;
        internal const int GroundCoverSlot = 3;
        internal const int VineSlot = 5;
        internal const string BankShrubFormat = "bank-v1";
        internal const string SlopeGroundFormat = "slope-v2";
        internal const string IvyVineFormat = "ivy-v1";
        private const uint BankShrubTag = 0x00000102u;
        private const uint IvyVineTag = 0x00000105u;

        internal readonly struct Instance
        {
            public readonly float X, Y, Z, YawRadians, PitchRadians, Scale;
            public readonly int Palette;
            public readonly bool BankShrub, IvyVine;

            public Instance(float x, float y, float z, float yawRadians, float pitchRadians, float scale, int palette,
                bool bankShrub, bool ivyVine = false)
            {
                X = x;
                Y = y;
                Z = z;
                YawRadians = yawRadians;
                PitchRadians = pitchRadians;
                Scale = scale;
                Palette = palette;
                BankShrub = bankShrub;
                IvyVine = ivyVine;
            }
        }

        internal static float[,] ReadHeights(string path, int samples, CancellationToken cancellation)
        {
            using var file = File.OpenRead(path);
            if (file.Length != 2L * samples * samples)
                throw new InvalidDataException($"Invalid height sample count in {path}");

            using var reader = new BinaryReader(file);
            var heights = new float[samples, samples];
            for (int z = 0; z < samples; z++)
            {
                cancellation.ThrowIfCancellationRequested();
                for (int x = 0; x < samples; x++) heights[z, x] = reader.ReadUInt16() / 65535f;
            }
            return heights;
        }

        internal static Instance[] ReadInstances(string path, float size, int limit, CancellationToken cancellation,
            bool slopeGround = false, bool bankShrubs = false, bool ivyVines = false)
        {
            using var file = File.OpenRead(path);
            if (file.Length % RecordBytes != 0 || file.Length / RecordBytes > limit)
                throw new InvalidDataException($"Invalid or over-budget placement count in {path}");

            using var reader = new BinaryReader(file);
            return ReadInstances(reader, (int)(file.Length / RecordBytes), size, path, cancellation, -1, slopeGround, bankShrubs, ivyVines);
        }

        internal static Instance[] ReadInstances(BinaryReader reader, int count, float size, string path,
            CancellationToken cancellation, int requiredPalette = -1) =>
            ReadInstances(reader, count, size, path, cancellation, requiredPalette, false, false, false);

        private static Instance[] ReadInstances(BinaryReader reader, int count, float size, string path,
            CancellationToken cancellation, int requiredPalette, bool slopeGround, bool bankShrubs, bool ivyVines)
        {
            var instances = new Instance[count];
            for (int i = 0; i < instances.Length; i++)
            {
                if ((i & 511) == 0) cancellation.ThrowIfCancellationRequested();
                float x = reader.ReadSingle();
                float y = reader.ReadSingle();
                float z = reader.ReadSingle();
                float yaw = reader.ReadSingle();
                float scale = reader.ReadSingle();
                uint palette = reader.ReadUInt32();
                bool bankShrub = bankShrubs && palette == BankShrubTag;
                bool ivyVine = ivyVines && palette == IvyVineTag;
                float pitch = 0;
                if (bankShrub) palette = ShrubSlot;
                else if (ivyVine) palette = VineSlot;
                else if (slopeGround && (palette & 0xffff00ffu) == GroundCoverSlot)
                {
                    pitch = unchecked((sbyte)(palette >> 8)) / 128f;
                    palette = GroundCoverSlot;
                }
                if (!Finite(x) || !Finite(y) || !Finite(z) || !Finite(yaw) || !Finite(scale) ||
                    x < 0 || x >= size || z < 0 || z >= size || scale <= 0 || palette >= PaletteCount ||
                    (requiredPalette >= 0 && palette != (uint)requiredPalette))
                    throw new InvalidDataException($"Invalid placement {i} in {path}");
                instances[i] = new Instance(x, y, z, yaw, pitch, scale, (int)palette, bankShrub, ivyVine);
            }
            return instances;
        }

        internal static string Inside(string directory, string relativePath)
        {
            if (string.IsNullOrEmpty(relativePath) || Path.IsPathRooted(relativePath))
                throw new InvalidDataException($"Expected a pack-relative path, received '{relativePath}'");
            var root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var path = Path.GetFullPath(Path.Combine(root, relativePath));
            if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
                throw new InvalidDataException($"Pack path leaves its directory: {relativePath}");
            return path;
        }

        internal static double? ReadBankShrubSplit(string json)
        {
            using var input = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(json), XmlDictionaryReaderQuotas.Max);
            input.MoveToContent();
            input.ReadStartElement();
            double? cutoff = null;
            while (input.MoveToContent() == XmlNodeType.Element)
            {
                if (input.LocalName != "bankShrubSplitM")
                {
                    input.Skip();
                    continue;
                }
                cutoff = null;
                if (input.GetAttribute("type") != "number")
                {
                    input.Skip();
                    continue;
                }
                if (double.TryParse(input.ReadElementContentAsString(), NumberStyles.Float, CultureInfo.InvariantCulture, out double value) &&
                    !double.IsNaN(value) && !double.IsInfinity(value)) cutoff = value;
            }
            return cutoff;
        }

        // JsonUtility can coerce optional numeric arrays. Read the wire types before using them as mesh spacing.
        internal static byte[][] ReadMediumRefinements(string json, int cellCount, float size, int samples, string terrain)
        {
            using var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(json), XmlDictionaryReaderQuotas.Max);
            reader.MoveToContent();
            reader.ReadStartElement();
            while (reader.MoveToContent() == XmlNodeType.Element && reader.LocalName != "cells") reader.Skip();
            if (reader.NodeType != XmlNodeType.Element || reader.GetAttribute("type") != "array")
                throw new InvalidDataException("Expected the ravine cell list.");
            reader.ReadStartElement();
            byte[][] refinements = null;
            int cell = 0;
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                if (cell >= cellCount || reader.GetAttribute("type") != "object")
                    throw new InvalidDataException("Invalid ravine cell descriptor.");
                reader.ReadStartElement();
                while (reader.MoveToContent() == XmlNodeType.Element)
                {
                    if (reader.LocalName != "mediumRefinement") { reader.Skip(); continue; }
                    if (terrain != "adaptive-v1" || size != 128 || samples != 65)
                        throw new InvalidDataException("Ravine mediumRefinement requires adaptive-v1, 128 m cells and a 65-sample grid.");
                    if (refinements == null) refinements = new byte[cellCount][];
                    if (refinements[cell] != null || reader.GetAttribute("type") != "array")
                        throw new InvalidDataException("Invalid or duplicate ravine mediumRefinement array.");
                    refinements[cell] = ReadRefinementSpans(reader);
                }
                reader.ReadEndElement();
                cell++;
            }
            if (cell != cellCount) throw new InvalidDataException("Ravine refinement cell count mismatch.");
            return refinements;
        }

        private static byte[] ReadRefinementSpans(XmlDictionaryReader reader)
        {
            reader.ReadStartElement();
            var spans = new byte[256];
            int previous = -1;
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                if (reader.GetAttribute("type") != "number" ||
                    !double.TryParse(reader.ReadElementContentAsString(), NumberStyles.Float, CultureInfo.InvariantCulture, out double number) ||
                    !(number >= 0 && number <= 511) || number != Math.Floor(number) || (int)number / 2 <= previous)
                    throw new InvalidDataException("Ravine mediumRefinement needs sorted, unique block indices encoded as integers from 0 to 511.");
                int code = (int)number;
                previous = code / 2;
                spans[previous] = (byte)((code & 1) == 0 ? 2 : 1);
            }
            reader.ReadEndElement();
            return spans;
        }

        internal static bool Finite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
    }
}
