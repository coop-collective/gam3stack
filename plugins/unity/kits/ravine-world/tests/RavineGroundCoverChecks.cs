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

    private static void Reject(string json, string directory)
    {
        try { RavineGroundCover.Load(json, directory); }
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
            File.WriteAllBytes(file, new byte[] { 1, 2, 3 });
            Reject(json, directory);
            File.WriteAllBytes(file, new byte[] { 1, 2, 3, 4, 5 });
            Reject(json, directory);

            foreach (string path in paths)
            {
                atlas = RavineGroundCover.Load(File.ReadAllText(path), Path.GetDirectoryName(Path.GetFullPath(path)));
                Check(atlas != null, $"Ground-cover atlas missing in {path}");
                int middle = atlas.Size / 2;
                double firstX = atlas.OriginX + .5 * atlas.TexelM, firstZ = atlas.OriginZ + .5 * atlas.TexelM;
                Check(atlas.Sample(firstX, firstZ) == atlas.Pixels[0] / 255f &&
                    atlas.Sample(firstX + middle * atlas.TexelM, firstZ + middle * atlas.TexelM) ==
                    atlas.Pixels[middle * atlas.Size + middle] / 255f, "Published atlas does not map to its texel centres.");
                Console.WriteLine($"GAM3RAVINE-COVER: {path} {atlas.Size}x{atlas.Size} bytes={atlas.Pixels.Length} " +
                    $"origin=({atlas.OriginX},{atlas.OriginZ}) texel={atlas.TexelM} inverseExtent={atlas.InverseExtent}");
            }
        }
        finally { Directory.Delete(directory, true); }
    }
}
