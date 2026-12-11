using System;
using System.IO;
using System.Threading;
using Gam3.Ravine;

internal static class RavineWireChecks
{
    private static void Check(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    private static void Reject<T>(Action action) where T : Exception
    {
        try { action(); }
        catch (T) { return; }
        throw new Exception($"Expected {typeof(T).Name}.");
    }

    private static void WriteRecord(string path, float x, uint palette)
    {
        using var writer = new BinaryWriter(File.Create(path));
        writer.Write(x);
        writer.Write(-4.25f);
        writer.Write(3f);
        writer.Write(1.75f);
        writer.Write(0.5f);
        writer.Write(palette);
    }

    public static void Main(string[] paths)
    {
        string root = Path.Combine(Path.GetTempPath(), "gam3-ravine-wire-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            string samples = RavineWire.Inside(root, "heights.r16");
            File.WriteAllBytes(samples, new byte[] { 0, 0, 0, 128, 255, 255, 254, 255 });
            var heights = RavineWire.ReadHeights(samples, 2, CancellationToken.None);
            Check(heights[0, 0] == 0 && heights[1, 0] == 1, "Height decoding transposed rows or byte order.");
            Check(Math.Abs(heights[0, 1] - 32768f / 65535f) < 1e-7f, "Wrong height quantization.");
            Reject<InvalidDataException>(() => RavineWire.ReadHeights(samples, 3, CancellationToken.None));
            Reject<InvalidDataException>(() => RavineWire.Inside(root, "../heights.r16"));

            string positions = RavineWire.Inside(root, "plants.instances");
            WriteRecord(positions, 17.5f, 6);
            var records = RavineWire.ReadInstances(positions, 128, 1, CancellationToken.None);
            Check(records.Length == 1 && records[0].X == 17.5f && records[0].Y == -4.25f && records[0].Z == 3 &&
                  records[0].YawRadians == 1.75f && records[0].Scale == 0.5f && records[0].Palette == 6,
                "Placement decoding changed field order, local position, height, orientation, scale, or palette.");
            Reject<InvalidDataException>(() => RavineWire.ReadInstances(positions, 128, 0, CancellationToken.None));
            Reject<OperationCanceledException>(() => RavineWire.ReadInstances(positions, 128, 1, new CancellationToken(true)));

            string proxy = RavineWire.Inside(root, "cover.proxy");
            WriteRecord(proxy, 25f, 3);
            var cover = RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None);
            Check(cover.Length == 1 && cover[0].Palette == 3 && cover[0].Scale == 0.5f && cover[0].PitchRadians == 0,
                "Medium ground cover must use the ordinary slot-3 placement record.");
            using (var horizon = new BinaryReader(File.OpenRead(proxy)))
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(horizon, 1, 128, proxy, CancellationToken.None, 6));

            foreach (var (word, pitch) in new[] { (0x00007f03u, 127f / 128), (0x00008003u, -1f), (0x0000ff03u, -1f / 128) })
            {
                WriteRecord(proxy, 25f, word);
                var clump = RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None, slopeGround: true)[0];
                Check(clump.Palette == 3 && clump.PitchRadians == pitch && clump.YawRadians == 1.75f && clump.Scale == 0.5f,
                    "Sloped medium placement must preserve its slot and decode signed pitch in units of 1/128 radian.");
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None));
            }
            foreach (uint word in new[] { 0x00010103u, 0x00000104u, 0x00000106u })
            {
                WriteRecord(proxy, 25f, word);
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None, slopeGround: true));
            }
            using (var horizon = new BinaryReader(File.OpenRead(proxy)))
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(horizon, 1, 128, proxy, CancellationToken.None, 6));

            foreach (string shrubs in new[] { positions, proxy })
            {
                WriteRecord(shrubs, 25f, 0x00000102u);
                var bank = RavineWire.ReadInstances(shrubs, 128, 1, CancellationToken.None, bankShrubs: true)[0];
                Check(bank.BankShrub && bank.Palette == RavineWire.ShrubSlot && bank.PitchRadians == 0,
                    "Bank shrub tags must retain canonical slot 2 with no pitch.");
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(shrubs, 128, 1, CancellationToken.None, slopeGround: true));
                foreach (uint word in new[] { 0x00000202u, 0x00010102u, 0x00000101u })
                {
                    WriteRecord(shrubs, 25f, word);
                    Reject<InvalidDataException>(() => RavineWire.ReadInstances(shrubs, 128, 1, CancellationToken.None, true, true));
                }
                WriteRecord(shrubs, 25f, 2);
                var ordinary = RavineWire.ReadInstances(shrubs, 128, 1, CancellationToken.None, bankShrubs: true)[0];
                Check(!ordinary.BankShrub && ordinary.Palette == RavineWire.ShrubSlot, "Ordinary shrubs must retain their base mesh slot.");
            }
            WriteRecord(proxy, 25f, 0x00000102u);
            using (var horizon = new BinaryReader(File.OpenRead(proxy)))
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(horizon, 1, 128, proxy, CancellationToken.None, 6));
            var bankWithIvy = RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None, true, true, true)[0];
            Check(bankWithIvy.BankShrub && !bankWithIvy.IvyVine && bankWithIvy.Palette == RavineWire.ShrubSlot,
                "Enabling ivy must preserve bank shrub placement.");
            WriteRecord(proxy, 25f, 0x0000ff03u);
            var mixedClump = RavineWire.ReadInstances(proxy, 128, 1, CancellationToken.None, true, true, true)[0];
            Check(!mixedClump.BankShrub && !mixedClump.IvyVine && mixedClump.Palette == 3 && mixedClump.PitchRadians == -1f / 128,
                "Slope pitch must decode when all placement features are enabled.");

            foreach (string vines in new[] { positions, proxy })
            {
                WriteRecord(vines, 25f, 0x00000105u);
                var ivy = RavineWire.ReadInstances(vines, 128, 1, CancellationToken.None, ivyVines: true)[0];
                Check(ivy.IvyVine && !ivy.BankShrub && ivy.Palette == RavineWire.VineSlot && ivy.PitchRadians == 0 &&
                    ivy.X == 25f && ivy.Y == -4.25f && ivy.Z == 3 && ivy.YawRadians == 1.75f && ivy.Scale == 0.5f,
                    "Tagged ivy must retain canonical slot 5 and its original placement.");
                Reject<InvalidDataException>(() => RavineWire.ReadInstances(vines, 128, 1, CancellationToken.None, true, true));
                using (var horizon = new BinaryReader(File.OpenRead(vines)))
                    Reject<InvalidDataException>(() => RavineWire.ReadInstances(horizon, 1, 128, vines, CancellationToken.None, 6));
                foreach (uint word in new[] { 0x00000205u, 0x00010105u, 0x00000106u })
                {
                    WriteRecord(vines, 25f, word);
                    Reject<InvalidDataException>(() => RavineWire.ReadInstances(vines, 128, 1, CancellationToken.None, true, true, true));
                }
                WriteRecord(vines, 25f, 5);
                var vine = RavineWire.ReadInstances(vines, 128, 1, CancellationToken.None, ivyVines: true)[0];
                Check(!vine.IvyVine && vine.Palette == RavineWire.VineSlot, "Ordinary vines must retain their base mesh slot.");
            }

            foreach (string json in new[] { "{}", "{\"nested\":{\"bankShrubSplitM\":11.2}}", "{\"bankShrubSplitM\":null}",
                "{\"bankShrubSplitM\":\"11.2\"}", "{\"bankShrubSplitM\":true}", "{\"bankShrubSplitM\":[11.2]}",
                "{\"bankShrubSplitM\":{\"value\":11.2}}", "{\"bankShrubSplitM\":1e9999}" })
                Check(!RavineWire.ReadBankShrubSplit(json).HasValue, "Missing or invalid cutoff must preserve the unsplit groups.");
            Check(RavineWire.ReadBankShrubSplit("{\"bankShrubSplitM\":-1.125e1}") == -11.25,
                "A finite negative cutoff is measured in pack metres.");
            Check(RavineWire.ReadBankShrubSplit("{\"bankShrubSplitM\":0}") == 0,
                "A zero cutoff must enable the split.");
            Check(RavineWire.ReadBankShrubSplit("{\"bankShrubSplitM\":11.0000001}") > 11f,
                "A cutoff just above a packed height must retain its double precision.");

            string Cells(string entries) => "{\"cells\":[" + entries + "]}";
            string Codes(string value) => Cells("{\"mediumRefinement\":" + value + "}");
            var spans = RavineWire.ReadMediumRefinements(Cells("{},{\"mediumRefinement\":[0.0,3.5e1,511]},{\"mediumRefinement\":[]}"),
                3, 128, 65, "adaptive-v1");
            Check(spans[0] == null && spans[1][0] == 2 && spans[1][17] == 1 && spans[1][255] == 1 &&
                spans[1][1] == 0 && spans[2][0] == 0, "Refinement must preserve cell ownership, index order and spacing.");
            Check(RavineWire.ReadMediumRefinements(Cells("{\"extra\":{\"mediumRefinement\":null}}"),
                1, 256, 129, null) == null, "Legacy cells do not require adaptive-v1 or a fixed grid.");
            foreach (var value in new[] { "null", "false", "{}", "\"2\"", "[\"2\"]", "[true]", "[{}]", "[-1]", "[512]",
                "[1.5]", "[0,0]", "[0,1]", "[4,2]", "[511,511]" })
                Reject<InvalidDataException>(() => RavineWire.ReadMediumRefinements(Codes(value), 1, 128, 65, "adaptive-v1"));
            Reject<InvalidDataException>(() => RavineWire.ReadMediumRefinements(
                Cells("{\"mediumRefinement\":[],\"mediumRefinement\":[]}"), 1, 128, 65, "adaptive-v1"));
            Reject<InvalidDataException>(() => RavineWire.ReadMediumRefinements(Codes("[]"), 1, 256, 65, "adaptive-v1"));
            Reject<InvalidDataException>(() => RavineWire.ReadMediumRefinements(Codes("[]"), 1, 128, 129, "adaptive-v1"));
            Reject<InvalidDataException>(() => RavineWire.ReadMediumRefinements(Codes("[]"), 1, 128, 65, null));

            WriteRecord(positions, float.NaN, 0);
            Reject<InvalidDataException>(() => RavineWire.ReadInstances(positions, 128, 1, CancellationToken.None));
            WriteRecord(positions, 128, 0);
            Reject<InvalidDataException>(() => RavineWire.ReadInstances(positions, 128, 1, CancellationToken.None));
            WriteRecord(positions, 6, 7);
            Reject<InvalidDataException>(() => RavineWire.ReadInstances(positions, 128, 1, CancellationToken.None));
            File.WriteAllBytes(positions, new byte[] { 1 });
            Reject<InvalidDataException>(() => RavineWire.ReadInstances(positions, 128, 1, CancellationToken.None));

            var counts = new int[RavineWire.PaletteCount];
            foreach (string input in paths)
            {
                if (input.EndsWith(".r16", StringComparison.Ordinal)) RavineWire.ReadHeights(input, 65, CancellationToken.None);
                else
                {
                    foreach (var record in RavineWire.ReadInstances(input, 128, 262144, CancellationToken.None))
                        counts[record.Palette]++;
                }
            }
            Console.WriteLine("GAM3RAVINE-WIRE: PASS palette=[" + string.Join(",", counts) + "]");
        }
        finally { Directory.Delete(root, true); }
    }
}
