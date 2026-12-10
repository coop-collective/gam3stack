using System;
using System.Threading;

namespace Gam3.Ravine
{
    internal static class RavineGrassOrder
    {
        private const int Grid = 64;
        private static readonly int[] MortonAxis = MakeMortonAxis();

        private static int[] MakeMortonAxis()
        {
            // Leave the odd bits open for the other axis of the Morton code.
            var axis = new int[Grid];
            for (int i = 1; i < Grid; i++) axis[i] = (axis[i >> 1] << 2) | (i & 1);
            return axis;
        }

        private static int Bin(RavineWire.Instance item, double binsPerMetre)
        {
            int x = Math.Min(Grid - 1, (int)(item.X * binsPerMetre));
            int z = Math.Min(Grid - 1, (int)(item.Z * binsPerMetre));
            return MortonAxis[x] | (MortonAxis[z] << 1);
        }

        internal static void Apply(RavineWire.Instance[] items, float cellSize, int batchLimit, CancellationToken token)
        {
            if (items.Length <= batchLimit) return;
            double binsPerMetre = Grid / (double)cellSize;
            var offsets = new int[Grid * Grid];
            int count = 0;
            foreach (var item in items)
            {
                if (item.Palette != RavineWire.GroundCoverSlot) continue;
                offsets[Bin(item, binsPerMetre)]++;
                count++;
            }
            if (count <= batchLimit) return;
            token.ThrowIfCancellationRequested();

            int start = 0;
            for (int i = 0; i < offsets.Length; i++)
            {
                int length = offsets[i];
                offsets[i] = start;
                start += length;
            }
            // Stable within each bin. Only grass positions in the decoded array are replaced.
            var grass = new RavineWire.Instance[count];
            foreach (var item in items)
                if (item.Palette == RavineWire.GroundCoverSlot) grass[offsets[Bin(item, binsPerMetre)]++] = item;
            token.ThrowIfCancellationRequested();
            int next = 0;
            for (int i = 0; i < items.Length; i++)
                if (items[i].Palette == RavineWire.GroundCoverSlot) items[i] = grass[next++];
        }
    }
}
