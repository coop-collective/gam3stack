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
            var page = RavineSkylineWire.Read(file, expected)[0];
            Check(page.X == -2 && page.Z == -1 && page.Vertices[0].X == 128 && page.Vertices[1].Height == 32768 &&
                page.Vertices[2].Height == 65535 && page.Indices[1] == 1, "Skyline records changed fields, metre units or byte order.");
            Write(129, upward);
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(126, upward);
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, new ushort[] { 0, 2, 1 });
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, new ushort[] { 0, 0, 1 });
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, new ushort[] { 0, 1, 3 });
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, upward, 2049);
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, upward, 4);
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, upward, trailing: true);
            Reject(() => RavineSkylineWire.Read(file, expected));
            Write(128, upward, magic: 0x31483347);
            Reject(() => RavineSkylineWire.Read(file, expected));
            expected[(-1, -1)] = (128, 128, 512, 256);
            Write(128, upward);
            Reject(() => RavineSkylineWire.Read(file, expected));
            using (var writer = new BinaryWriter(File.Create(file)))
            {
                writer.Write(0x31533347u);
                writer.Write(2u);
                WritePage(writer, -2, 128, upward);
                WritePage(writer, -2, 128, upward);
            }
            Reject(() => RavineSkylineWire.Read(file, expected));
            Console.WriteLine("GAM3RAVINE-SKYLINE: PASS");
        }
        finally { Directory.Delete(directory, true); }
    }
}
