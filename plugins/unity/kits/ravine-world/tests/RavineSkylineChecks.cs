using System;
using System.Collections.Generic;
using System.IO;
using Gam3.Ravine;

internal static class RavineSkylineChecks
{
    private static void Check(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    private static void Reject(Action action)
    {
        try { action(); }
        catch (InvalidDataException) { return; }
        throw new Exception("An invalid skyline descriptor or data file was accepted.");
    }

    private static void WritePage(BinaryWriter writer, int pageX, ushort x, ushort[] indices, ushort advertisedVertices = 3)
    {
        writer.Write(pageX);
        writer.Write(-1);
        writer.Write(advertisedVertices);
        writer.Write((ushort)indices.Length);
        foreach (ushort value in new ushort[] { x, 128, 0, x, 256, 32768, 512, 128, 65535 }) writer.Write(value);
        foreach (ushort index in indices) writer.Write(index);
    }

    public static void Main()
    {
        string directory = Path.Combine(Path.GetTempPath(), "gam3-ravine-skyline-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            string file = Path.Combine(directory, "skyline.bin");
            Check(RavineSkylineWire.ParsePath("{\"nested\":{\"skyline\":null}}", directory) == null,
                "Only a top-level descriptor activates the skyline.");
            string json = "{\"skyline\":{\"data\":\"skyline.bin\"}}";
            Check(RavineSkylineWire.ParsePath(json, directory) == file, "A pack-relative path should resolve exactly.");
            Reject(() => RavineSkylineWire.ParsePath("{\"skyline\":null}", directory));
            Reject(() => RavineSkylineWire.ParsePath("{\"skyline\":{\"data\":\"../skyline.bin\"}}", directory));
            Reject(() => RavineSkylineWire.ParsePath("{\"skyline\":{\"data\":\"a\",\"data\":\"b\"}}", directory));
            Reject(() => RavineSkylineWire.ParsePath("{\"skyline\":{\"data\":\"a\"},\"skyline\":{\"data\":\"b\"}}", directory));

            var expected = new Dictionary<(int, int), (int, int, int, int)> { [(-2, -1)] = (128, 128, 512, 256) };
            RavineSkylineWire.Page[] Read() => RavineSkylineWire.Read(file, expected, -32, 308);
            ushort[] upward = { 0, 1, 2 };
            void Write(ushort x, ushort[] indices, ushort advertisedVertices = 3, bool trailing = false, uint magic = 0x31533347)
            {
                using var writer = new BinaryWriter(File.Create(file));
                writer.Write(magic);
                writer.Write(1u);
                WritePage(writer, -2, x, indices, advertisedVertices);
                if (trailing) writer.Write((byte)0);
            }

            Write(128, upward);
            var page = Read()[0];
            Check(page.X == -2 && page.Z == -1 && page.Vertices[0].X == 128 && page.Vertices[1].Height == 32768 &&
                page.Vertices[2].Height == 65535 && page.Indices[1] == 1, "Skyline records changed fields, metre units or byte order.");
            Check(page.Stands == null, "Legacy skyline pages must omit stands.");
            void WriteStands(uint count, params float[] values)
            {
                Write(128, upward, magic: 0x32533347);
                using var writer = new BinaryWriter(new FileStream(file, FileMode.Append));
                writer.Write(count);
                foreach (float v in values) writer.Write(v);
            }
            WriteStands(0);
            Check(Read()[0].Stands.Length == 0, "Empty canopy pages must retain their format.");
            WriteStands(2, 128, -32, 128, -1.2f, 16, .25f, 511.5f, 308, 255.5f, 5.2f, .5f, 16);
            var stands = Read()[0].Stands;
            Check(stands.Length == 2 && stands[0].Yaw == -1.2f && stands[0].Width == 16 && stands[0].Height == .25f &&
                stands[1].X == 511.5f && stands[1].Y == 308 && stands[1].Z == 255.5f, "Canopy wire fields changed.");
            Write(128, upward, magic: 0x32533347);
            Reject(() => Read());
            WriteStands(65);
            Reject(() => Read());
            WriteStands(1, 128, 100, 128, 0, 1);
            Reject(() => Read());
            WriteStands(2, 128, 100, 128, 0, 1, 1, 191.9f, 200, 191.9f, 1, 2, 3);
            Reject(() => Read());
            foreach (var invalid in new (int index, float value)[] {
                (0,127), (0,512), (2,127), (2,256), (1,-32.1f), (1,309), (3,float.PositiveInfinity),
                (4,0), (4,16.1f), (5,-1), (5,17), (0,float.NaN), (1,float.NaN), (2,float.NaN),
                (3,float.NaN), (4,float.NaN), (5,float.NaN) })
            {
                float[] record = { 128, 0, 128, 0, 1, 1 };
                record[invalid.index] = invalid.value;
                WriteStands(1, record);
                Reject(() => Read());
            }
            WriteStands(0, 1);
            Reject(() => Read());
            Write(129, upward);
            Reject(() => Read());
            Write(126, upward);
            Reject(() => Read());
            Write(128, new ushort[] { 0, 2, 1 });
            Reject(() => Read());
            Write(128, new ushort[] { 0, 0, 1 });
            Reject(() => Read());
            Write(128, new ushort[] { 0, 1, 3 });
            Reject(() => Read());
            Write(128, upward, 2049);
            Reject(() => Read());
            Write(128, upward, 4);
            Reject(() => Read());
            Write(128, upward, trailing: true);
            Reject(() => Read());
            Write(128, upward, magic: 0x31483347);
            Reject(() => Read());
            expected[(-1, -1)] = (128, 128, 512, 256);
            Write(128, upward);
            Reject(() => Read());
            using (var writer = new BinaryWriter(File.Create(file)))
            {
                writer.Write(0x31533347u);
                writer.Write(2u);
                WritePage(writer, -2, 128, upward);
                WritePage(writer, -2, 128, upward);
            }
            Reject(() => Read());
            Console.WriteLine("GAM3RAVINE-SKYLINE: PASS");
        }
        finally { Directory.Delete(directory, true); }
    }
}
