using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Gam3.Ravine
{
    internal sealed class RavineGroundCover
    {
        private sealed class Descriptor
        {
            public string file = null;
            public int size = 0;
            public float[] originM = null;
            public float texelM = 0;
        }

        internal readonly int Size;
        internal readonly float OriginX, OriginZ, TexelM, InverseExtent;
        internal readonly byte[] Pixels;

        private RavineGroundCover(Descriptor source, byte[] pixels)
        {
            Size = source.size;
            OriginX = source.originM[0];
            OriginZ = source.originM[1];
            TexelM = source.texelM;
            InverseExtent = (float)(1.0 / (Size * (double)TexelM));
            Pixels = pixels;
        }

        internal static RavineGroundCover Load(string manifest, string directory, string property = "groundCover")
        {
            using var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(manifest), XmlDictionaryReaderQuotas.Max);
            reader.MoveToContent();
            reader.ReadStartElement();
            RavineGroundCover atlas = null;
            while (reader.MoveToContent() == XmlNodeType.Element)
            {
                if (reader.LocalName == property)
                {
                    if (atlas != null || reader.GetAttribute("type") != "object")
                        throw new InvalidDataException($"Invalid or duplicate ravine {property} atlas descriptor.");
                    using var subtree = reader.ReadSubtree();
                    XElement entry = XElement.Load(subtree);
                    XElement file = entry.Element("file"), origin = entry.Element("originM");
                    double size = Number(entry.Element("size"), property);
                    if ((string)file?.Attribute("type") != "string" || (string)origin?.Attribute("type") != "array" ||
                        size != Math.Floor(size) || size < 1 || size > 2048)
                        throw new InvalidDataException($"Invalid ravine {property} atlas descriptor.");
                    atlas = Load(new Descriptor { file = file.Value, size = (int)size,
                        originM = origin.Elements().Select(point => (float)Number(point, property)).ToArray(),
                        texelM = (float)Number(entry.Element("texelM"), property) }, directory, property);
                }
                reader.Skip();
            }
            return atlas;
        }

        private static double Number(XElement element, string property)
        {
            if ((string)element?.Attribute("type") != "number" ||
                !double.TryParse(element.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out double value) ||
                double.IsNaN(value) || double.IsInfinity(value))
                throw new InvalidDataException($"Invalid number in the ravine {property} atlas descriptor.");
            return value;
        }

        private static RavineGroundCover Load(Descriptor source, string directory, string property)
        {
            double extent = source.size * (double)source.texelM;
            if (source.size < 1 || source.size > 2048 || source.originM?.Length != 2 ||
                !RavineWire.Finite(source.originM[0]) || !RavineWire.Finite(source.originM[1]) ||
                !RavineWire.Finite(source.texelM) || source.texelM <= 0 || !RavineWire.Finite((float)(1.0 / extent)))
                throw new InvalidDataException($"Invalid ravine {property} atlas descriptor.");
            string path = RavineWire.Inside(directory, source.file);
            int expected = source.size * source.size;
            using var stream = File.OpenRead(path);
            if (stream.Length != expected)
                throw new InvalidDataException($"Ravine {property} atlas needs exactly {expected} bytes: {path}");
            using var reader = new BinaryReader(stream);
            byte[] bytes = reader.ReadBytes(expected);
            if (bytes.Length != expected || stream.ReadByte() != -1)
                throw new InvalidDataException($"Ravine {property} atlas changed during loading: {path}");
            return new RavineGroundCover(source, bytes);
        }

        internal float Sample(double packX, double packZ)
        {
            // Match clamped GPU bilinear filtering of the z-major atlas in metre space.
            double x = TexelPosition(packX, OriginX), z = TexelPosition(packZ, OriginZ);
            int x0 = (int)x, z0 = (int)z;
            int x1 = Math.Min(x0 + 1, Size - 1), z1 = Math.Min(z0 + 1, Size - 1);
            double a = Blend(Pixels[z0 * Size + x0], Pixels[z0 * Size + x1], x - x0);
            double b = Blend(Pixels[z1 * Size + x0], Pixels[z1 * Size + x1], x - x0);
            return (float)(Blend(a, b, z - z0) / 255);
        }

        internal bool HasCoverage(double minX, double minZ, double maxX, double maxZ)
        {
            int x0 = (int)TexelPosition(minX, OriginX), z0 = (int)TexelPosition(minZ, OriginZ);
            int x1 = (int)Math.Ceiling(TexelPosition(maxX, OriginX)), z1 = (int)Math.Ceiling(TexelPosition(maxZ, OriginZ));
            for (int z = z0; z <= z1; z++)
                for (int x = x0; x <= x1; x++)
                    if (Pixels[z * Size + x] != 0) return true;
            return false;
        }

        private double TexelPosition(double packM, float originM) =>
            Math.Max(0, Math.Min(Size - 1, (packM - originM) / TexelM - .5));

        private static double Blend(double a, double b, double fraction) => a + (b - a) * fraction;
    }
}
