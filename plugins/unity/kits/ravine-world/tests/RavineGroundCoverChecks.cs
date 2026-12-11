using System;
using System.IO;
using Gam3.Ravine;

internal static class RavineGroundCoverChecks
{
    private const string Descriptor = "{\"file\":\"cover.r8\",\"size\":2,\"originM\":[-6,-4],\"texelM\":4}";

    private static void Check(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    private static void Reject(string json, string directory, string property = "groundCover")
    {
        try { RavineGroundCover.Load(json, directory, property); }
        catch (InvalidDataException) { return; }
        throw new Exception("Accepted an invalid atlas descriptor or payload.");
    }

    public static void Main(string[] paths)
    {
        string directory = Path.Combine(Path.GetTempPath(), "gam3-ravine-cover-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            string file = Path.Combine(directory, "cover.r8");
            File.WriteAllBytes(file, new byte[] { 8, 85, 157, 254 });
            string json = "{\"groundCover\":" + Descriptor + "}";
            var atlas = RavineGroundCover.Load(json, directory);
            Check(atlas.Size == 2 && atlas.InverseExtent == .125f, "Incorrect atlas dimensions or UV scale.");
            Check(atlas.Sample(-4, -2) == 8f / 255 && atlas.Sample(0, -2) == 85f / 255 &&
                atlas.Sample(-4, 2) == 157f / 255 && atlas.Sample(0, 2) == 254f / 255, "Atlas texels are shifted or transposed.");
            Check(atlas.Sample(-2, 0) == 126f / 255, "Atlas is missing bilinear interpolation.");
            Check(atlas.Sample(-100, -100) == 8f / 255 && atlas.Sample(100, 100) == 254f / 255, "Atlas borders must clamp.");
            Check(RavineGroundCover.Load("{\"details\":{\"groundCover\":1}}", directory) == null, "Missing optional atlas must stay absent.");
            Reject("{\"groundCover\":null}", directory);
            Reject("{\"groundCover\":1}", directory);
            Reject(json.Replace("\"size\":2", "\"size\":2.5"), directory);
            Reject(json.Replace("\"size\":2", "\"size\":2049"), directory);
            Reject(json.Replace("[-6,-4]", "[-6]"), directory);
            Reject(json.Replace("\"texelM\":4", "\"texelM\":0"), directory);
            Reject(json.Replace("cover.r8", "../cover.r8"), directory);
            Reject("{\"groundCover\":" + Descriptor + ",\"groundCover\":" + Descriptor + "}", directory);

            string mossFile = Path.Combine(directory, "moss.r8");
            File.WriteAllBytes(mossFile, new byte[] { 255 });
            const string mossDescriptor = "{\"file\":\"moss.r8\",\"size\":1,\"originM\":[9,-2],\"texelM\":2}";
            string mossOnly = "{\"mossCover\":" + mossDescriptor + "}";
            string both = "{\"groundCover\":" + Descriptor + ",\"mossCover\":" + mossDescriptor + "}";
            var moss = RavineGroundCover.Load(both, directory, "mossCover");
            Check(moss.Size == 1 && moss.OriginX == 9 && moss.OriginZ == -2 && moss.TexelM == 2 && moss.Sample(10, -1) == 1,
                "Moss must use its own mapper and file.");
            Check(RavineGroundCover.Load(both, directory).Sample(-4, -2) == 8f / 255,
                "Moss must preserve the other atlas.");
            Check(RavineGroundCover.Load(mossOnly, directory) == null &&
                RavineGroundCover.Load(json, directory, "mossCover") == null, "Either atlas may be used independently.");
            Reject("{\"mossCover\":null}", directory, "mossCover");
            Reject("{\"mossCover\":" + mossDescriptor + ",\"mossCover\":" + mossDescriptor + "}", directory, "mossCover");
            Reject(mossOnly.Replace("\"texelM\":2", "\"texelM\":0"), directory, "mossCover");
            File.WriteAllBytes(mossFile, Array.Empty<byte>());
            Reject(both, directory, "mossCover");
            File.WriteAllBytes(mossFile, new byte[] { 0, 0, 0, 255 });
            moss = RavineGroundCover.Load("{\"mossCover\":{\"file\":\"moss.r8\",\"size\":2,\"originM\":[0,0],\"texelM\":4}}",
                directory, "mossCover");
            Check(!moss.HasCoverage(-8, -8, 2, 2) && !moss.HasCoverage(-8, 2, 2, 10),
                "Tiles outside all bilinear support must keep their existing layers.");
            Check(moss.HasCoverage(-8, -8, 2.5, 2.5) && moss.Sample(2.5, 2.5) > 0,
                "The bilinear border can supply moss beyond the last texel centre in a tile.");
            Check(moss.HasCoverage(100, 100, 101, 101), "Tile coverage must clamp like the shader.");

            File.WriteAllBytes(file, new byte[] { 1, 2, 3 });
            Reject(json, directory);
            File.WriteAllBytes(file, new byte[] { 1, 2, 3, 4, 5 });
            Reject(json, directory);

            foreach (string path in paths)
            {
                string manifest = File.ReadAllText(path);
                string pack = Path.GetDirectoryName(Path.GetFullPath(path));
                atlas = RavineGroundCover.Load(manifest, pack);
                Check(atlas != null, $"Ground-cover atlas missing in {path}");
                CheckPublished(atlas, path, "groundCover");
                moss = RavineGroundCover.Load(manifest, pack, "mossCover");
                if (moss != null) CheckPublished(moss, path, "mossCover");
            }
        }
        finally { Directory.Delete(directory, true); }
    }

    private static void CheckPublished(RavineGroundCover atlas, string path, string property)
    {
        int middle = atlas.Size / 2;
        double firstX = atlas.OriginX + .5 * atlas.TexelM, firstZ = atlas.OriginZ + .5 * atlas.TexelM;
        Check(atlas.Sample(firstX, firstZ) == atlas.Pixels[0] / 255f &&
            atlas.Sample(firstX + middle * atlas.TexelM, firstZ + middle * atlas.TexelM) ==
            atlas.Pixels[middle * atlas.Size + middle] / 255f, "Published atlas does not map to its texel centres.");
        Console.WriteLine($"GAM3RAVINE-COVER: {path} {property} {atlas.Size}x{atlas.Size} bytes={atlas.Pixels.Length} " +
            $"origin=({atlas.OriginX},{atlas.OriginZ}) texel={atlas.TexelM} inverseExtent={atlas.InverseExtent}");
    }
}
