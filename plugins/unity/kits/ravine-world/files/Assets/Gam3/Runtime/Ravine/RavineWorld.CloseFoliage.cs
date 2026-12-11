using System;
using System.Collections.Generic;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public const int CloseFoliageLimit = 24;
        private const float CloseEnter = 18f;
        private const float CloseExit = 23f;

        public PaletteEntry[] ClosePalette = Array.Empty<PaletteEntry>();
        public int CloseFoliageCount => activeClose.Count;
        public int SuppressedFineCardCount { get; private set; }

        private readonly struct ClosePlacement
        {
            public readonly Vector3 Position;
            public readonly float Yaw, Scale;

            public ClosePlacement(Vector3 position, float yaw, float scale)
            {
                Position = position;
                Yaw = yaw;
                Scale = scale;
            }
        }

        private sealed class CloseSlot
        {
            public PaletteEntry Entry;
            public Matrix4x4 Pose;
            public float BaseY, TopY, Radius;
            public readonly Matrix4x4[] Matrices = new Matrix4x4[CloseFoliageLimit];
            public int Count;
            public Bounds Bounds;
        }

        private readonly struct CloseChoice : IComparable<CloseChoice>
        {
            public readonly DrawBatch Batch;
            public readonly int Index;
            private readonly Vector2Int cell;
            private readonly float distance;

            public CloseChoice(DrawBatch batch, int index, Vector2Int cell, float distance)
            {
                Batch = batch;
                Index = index;
                this.cell = cell;
                this.distance = distance;
            }

            public int CompareTo(CloseChoice other)
            {
                int order = distance.CompareTo(other.distance);
                if (order != 0) return order;
                order = cell.x.CompareTo(other.cell.x);
                if (order != 0) return order;
                order = cell.y.CompareTo(other.cell.y);
                if (order != 0) return order;
                order = Batch.Slot.CompareTo(other.Batch.Slot);
                return order != 0 ? order : Index.CompareTo(other.Index);
            }
        }

        private CloseSlot[] closeSlots;
        private Matrix4x4[] filteredCardBatch;
        private readonly List<CloseChoice> closest = new List<CloseChoice>(CloseFoliageLimit);
        private readonly HashSet<(DrawBatch Batch, int Index)> activeClose = new HashSet<(DrawBatch Batch, int Index)>();

        private void ConfigureCloseFoliage()
        {
            if (ClosePalette == null || ClosePalette.Length == 0) return;
            if (ClosePalette.Length != Palette.Length)
                throw new InvalidOperationException("Close foliage requires one optional entry per ravine palette slot.");
            for (int i = 0; i < ClosePalette.Length; i++)
            {
                PaletteEntry entry = ClosePalette[i];
                // Empty serialized Unity entries and null entries both leave this slot as ordinary foliage.
                if (entry == null || (entry.Mesh == null && (entry.Materials == null || entry.Materials.Length == 0))) continue;
                if (entry.Mesh == null || entry.Materials == null || entry.Materials.Length == 0 ||
                    entry.Materials.Length != entry.Mesh.subMeshCount)
                    throw new InvalidOperationException($"Close foliage slot {i} needs a mesh and one material per submesh.");
                foreach (Material material in entry.Materials)
                    if (material == null || !material.enableInstancing)
                        throw new InvalidOperationException($"Close foliage slot {i} needs instanced materials.");

                if (closeSlots == null) closeSlots = new CloseSlot[Palette.Length];
                Matrix4x4 pose = entry.MeshToPlacement.m33 == 0 ? Matrix4x4.identity : entry.MeshToPlacement;
                Bounds bounds = entry.Mesh.bounds;
                Vector3 center = pose.MultiplyPoint3x4(bounds.center);
                Vector3 extent = bounds.extents;
                Vector3 right = pose.MultiplyVector(Vector3.right * extent.x);
                Vector3 up = pose.MultiplyVector(Vector3.up * extent.y);
                Vector3 forward = pose.MultiplyVector(Vector3.forward * extent.z);
                float height = Mathf.Abs(right.y) + Mathf.Abs(up.y) + Mathf.Abs(forward.y);
                closeSlots[i] = new CloseSlot { Entry = entry, Pose = pose, BaseY = center.y - height,
                    TopY = center.y + height, Radius = center.magnitude + right.magnitude + up.magnitude + forward.magnitude };
            }
            if (closeSlots != null) filteredCardBatch = new Matrix4x4[InstanceBatchLimit];
        }

        private void SelectCloseFoliage(Vector3 eye)
        {
            if (closeSlots == null) return;
            closest.Clear();
            foreach (Cell cell in nearest)
            {
                if (cell.Fine == null || !IsCloseCell(cell.Key, eye)) continue;
                foreach (DrawBatch batch in cell.FineBatches)
                {
                    if (batch.ClosePlacements == null) continue;
                    CloseSlot slot = closeSlots[batch.Slot];
                    for (int i = 0; i < batch.ClosePlacements.Length; i++)
                    {
                        ClosePlacement item = batch.ClosePlacements[i];
                        float y = Mathf.Clamp(eye.y, item.Position.y + slot.BaseY * item.Scale,
                            item.Position.y + slot.TopY * item.Scale);
                        float score = (eye - new Vector3(item.Position.x, y, item.Position.z)).sqrMagnitude;
                        if (score > CloseExit * CloseExit ||
                            (score > CloseEnter * CloseEnter && !activeClose.Contains((batch, i)))) continue;
                        var candidate = new CloseChoice(batch, i, cell.Key, score);
                        int rank = closest.BinarySearch(candidate);
                        if (rank < 0) rank = ~rank;
                        if (rank >= CloseFoliageLimit) continue;
                        if (closest.Count == CloseFoliageLimit) closest.RemoveAt(CloseFoliageLimit - 1);
                        closest.Insert(rank, candidate);
                    }
                }
            }

            foreach (var active in activeClose) active.Batch.SuppressedCards.Clear();
            activeClose.Clear();
            foreach (CloseSlot slot in closeSlots)
                if (slot != null) slot.Count = 0;
            foreach (CloseChoice choice in closest)
            {
                DrawBatch batch = choice.Batch;
                if (batch.SuppressedCards == null) batch.SuppressedCards = new List<int>();
                batch.SuppressedCards.Add(choice.Index);
                activeClose.Add((batch, choice.Index));

                ClosePlacement item = batch.ClosePlacements[choice.Index];
                CloseSlot slot = closeSlots[batch.Slot];
                float extent = item.Scale * slot.Radius;
                var envelope = new Bounds(item.Position, Vector3.one * (2 * extent));
                if (slot.Count == 0) slot.Bounds = envelope;
                else slot.Bounds.Encapsulate(envelope);
                Matrix4x4 placement = Matrix4x4.TRS(item.Position,
                    Quaternion.Euler(0, item.Yaw * Mathf.Rad2Deg, 0), Vector3.one * item.Scale);
                slot.Matrices[slot.Count++] = placement * slot.Pose;
            }
        }

        private bool IsCloseCell(Vector2Int cell, Vector3 eye)
        {
            Vector3 origin = TileOrigin(cell);
            float x = eye.x - Mathf.Clamp(eye.x, origin.x, origin.x + manifest.cellSizeM);
            float z = eye.z - Mathf.Clamp(eye.z, origin.z, origin.z + manifest.cellSizeM);
            return x * x + z * z <= CloseExit * CloseExit;
        }

        private void DrawFineInstances(DrawBatch[] batches)
        {
            foreach (DrawBatch batch in batches)
            {
                int suppressed = batch.SuppressedCards?.Count ?? 0;
                SuppressedFineCardCount += suppressed;
                if (!hasGraphics) continue;
                if (suppressed == 0)
                    DrawInstanceRange(batch.Entry, batch.Matrices, batch.Bounds, 0, batch.Matrices.Length,
                        batch.Entry.CastShadows, true, batch.SubmissionBounds);
                else
                    DrawFilteredCards(batch);
            }
        }

        private void DrawFilteredCards(DrawBatch batch)
        {
            List<int> suppressed = batch.SuppressedCards;
            suppressed.Sort();
            int hidden = 0, count = 0;
            for (int i = 0; i < batch.Matrices.Length; i++)
            {
                if (hidden < suppressed.Count && suppressed[hidden] == i)
                {
                    hidden++;
                    continue;
                }
                filteredCardBatch[count++] = batch.Matrices[i];
                if (count != InstanceBatchLimit) continue;
                DrawInstanceRange(batch.Entry, filteredCardBatch, batch.Bounds, 0, count, batch.Entry.CastShadows, true);
                count = 0;
            }
            if (count != 0)
                DrawInstanceRange(batch.Entry, filteredCardBatch, batch.Bounds, 0, count, batch.Entry.CastShadows, true);
        }

        private void SubmitCloseFoliage()
        {
            if (!hasGraphics || closeSlots == null) return;
            foreach (CloseSlot slot in closeSlots)
                if (slot != null && slot.Count != 0)
                    DrawInstanceRange(slot.Entry, slot.Matrices, slot.Bounds, 0, slot.Count, slot.Entry.CastShadows, true);
        }

        private void DisableCloseFoliage()
        {
            foreach (var active in activeClose) active.Batch.SuppressedCards.Clear();
            activeClose.Clear();
            closest.Clear();
            closeSlots = null;
            filteredCardBatch = null;
            SuppressedFineCardCount = 0;
        }
    }
}
