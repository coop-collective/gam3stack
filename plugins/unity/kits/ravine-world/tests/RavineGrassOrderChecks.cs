using System;
using System.Linq;
using System.Threading;
using Gam3.Ravine;

internal static class RavineGrassOrderChecks
{
    public static void Main()
    {
        const int grass = RavineWire.GroundCoverSlot;
        RavineWire.Instance Item(float x, float z, int id, int palette = grass) =>
            new RavineWire.Instance(x, id, z, id * .3f, -.1f, .4f + id, palette, false);
        // In a 256 m cell the first four Morton bins cover 4 m squares.
        var input = new[] {
            Item(255.99f, 255.99f, 0), Item(3, 3, 1, 2), Item(5, 6, 2),
            Item(0, 0, 3), Item(5, 1, 4), Item(1, 5, 5), Item(7, 7, 6),
            Item(1, 5, 7, 4), Item(2, 1, 8)
        };
        var actual = (RavineWire.Instance[])input.Clone();
        RavineGrassOrder.Apply(actual, 256, 7, CancellationToken.None);
        if (!actual.SequenceEqual(input)) throw new Exception("A single complete grass batch changed order.");
        RavineGrassOrder.Apply(actual, 256, 6, CancellationToken.None);
        int[] expected = { 3, 1, 8, 4, 5, 2, 6, 7, 0 };
        if (!actual.SequenceEqual(expected.Select(i => input[i])))
            throw new Exception("Grass order, stable ties, non-grass positions or placement data changed.");
        RavineGrassOrder.Apply(actual, 256, 6, CancellationToken.None);
        if (!actual.SequenceEqual(expected.Select(i => input[i])))
            throw new Exception("Repeated ordering must preserve the batch.");
        Console.WriteLine("RAVINE_GRASS_ORDER_OK");
    }
}
