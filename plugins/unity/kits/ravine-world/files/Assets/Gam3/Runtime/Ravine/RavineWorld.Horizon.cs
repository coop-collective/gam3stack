using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public Material HorizonTerrainMaterial;
        [Min(0)] public int HorizonPageRadius = 8;
        [Min(1)] public int MaxHorizonReads = 2;
        [Min(1)] public int MaxHorizonPageChangesPerFrame = 1;
        [Min(1)] public int MaxHorizonCrownsPerPage = 8192;

        public bool HasHorizon => horizon != null;
        public int HorizonResidentPageCount => residentHorizon.Count;
        public int HorizonPendingReadCount => HasHorizon ? horizonReads.Count : 0;
        public int HorizonLoadedPageCount { get; private set; }
        public int HorizonCellCount { get; private set; }
        public int HorizonCrownCount { get; private set; }
        public int HorizonTerrainBatchCount { get; private set; }
        public int HorizonCrownBatchCount { get; private set; }
        public bool HorizonReady
        {
            get
            {
                if (HasHorizon && !center.HasValue) return false;
                foreach (HorizonPage page in nearestHorizon)
                    if (page.Surface == null) return false;
                return true;
            }
        }

        private sealed class HorizonDescriptor
        {
            public string Path;
            public HashSet<(int x, int z)> Children;
        }

        private sealed class HorizonPage
        {
            public Vector2Int Key;
            public HorizonDescriptor Descriptor;
            public bool Busy, Failed;
            public Mesh Surface, Water;
            public int[,] SubMeshRanges;
            public int[] WaterGroups;
            public Bounds[] Ranges, WaterRanges;
            public Vector2Int[] Children;
            public int[] CrownOffsets;
            public Matrix4x4[] CrownMatrices;
            public Bounds CrownBounds;
        }

        private sealed class HorizonDecode
        {
            public RavineHorizonWire.Child[] Children;
            public Exception Error;
        }

        private sealed class HorizonRead
        {
            public HorizonPage Page;
            public Task<HorizonDecode> Work;
        }

        private RavineHorizonWire.Definition horizon;
        private Material horizonMaterial, generatedHorizonMaterial;
        private readonly Dictionary<Vector2Int, HorizonDescriptor> horizonIndex = new Dictionary<Vector2Int, HorizonDescriptor>();
        private readonly Dictionary<Vector2Int, HorizonPage> residentHorizon = new Dictionary<Vector2Int, HorizonPage>();
        private readonly List<HorizonPage> nearestHorizon = new List<HorizonPage>();
        private readonly List<Vector2Int> retiredHorizon = new List<Vector2Int>();
        private readonly List<HorizonRead> horizonReads = new List<HorizonRead>();
        private Vector2Int? selectedHorizonPage;
        private int selectedHorizonRadius;

        private static Vector2Int HorizonPageKey(Vector2Int cell) =>
            new Vector2Int(RavineHorizonWire.PageAxis(cell.x), RavineHorizonWire.PageAxis(cell.y));

        private void ConfigureHorizon(string json, string directory)
        {
            horizon = RavineHorizonWire.Parse(json, manifest.cellSizeM);
            if (horizon == null) return;
            var expected = new Dictionary<Vector2Int, HashSet<(int x, int z)>>();
            foreach (Vector2Int cell in index.Keys)
            {
                Vector2Int key = HorizonPageKey(cell);
                if (!expected.TryGetValue(key, out var children))
                {
                    children = new HashSet<(int x, int z)>();
                    expected.Add(key, children);
                }
                children.Add((cell.x, cell.y));
            }
            foreach (RavineHorizonWire.Page page in horizon.pages)
            {
                if (page == null) throw new InvalidDataException("Ravine horizon has an empty page entry.");
                var key = new Vector2Int(page.x, page.z);
                if (!expected.TryGetValue(key, out var children))
                    throw new InvalidDataException($"Unexpected or repeated ravine horizon page {key}.");
                expected.Remove(key);
                horizonIndex.Add(key, new HorizonDescriptor { Path = RavineWire.Inside(directory, page.data), Children = children });
            }
            if (expected.Count != 0) throw new InvalidDataException("The ravine horizon is missing pages for some terrain cells.");

            horizonMaterial = HorizonTerrainMaterial;
            if (horizonMaterial == null || (horizonMaterial.HasProperty(ProxyControlId) &&
                !HasTerrainCover(horizonMaterial)))
            {
                Shader coverShader = (groundCover != null || mossCover != null) && GraphicsSettings.currentRenderPipeline == null ?
                    Shader.Find("Gam3/Ravine Coarse Terrain") : null;
                if (coverShader != null)
                {
                    generatedHorizonMaterial = new Material(coverShader);
                    generatedHorizonMaterial.SetFloat(FlatTerrainId, 1);
                    generatedHorizonMaterial.SetColor(TerrainColorId, new Color(.27f, .33f, .21f));
                    horizonMaterial = generatedHorizonMaterial;
                }
                else if (!CoarseTerrainMaterial.HasProperty(ProxyControlId)) horizonMaterial = CoarseTerrainMaterial;
                else
                {
                    Material template = GraphicsSettings.currentRenderPipeline?.defaultMaterial;
                    generatedHorizonMaterial = template != null ? new Material(template) : new Material(Shader.Find("Standard"));
                    generatedHorizonMaterial.color = new Color(.27f, .33f, .21f);
                    horizonMaterial = generatedHorizonMaterial;
                }
            }
            BindTerrainCover(horizonMaterial, ref horizonCoverProperties);
        }

        private void SelectHorizon(Vector2Int cell, int proxyRadius)
        {
            if (!HasHorizon) return;
            Vector2Int pageKey = HorizonPageKey(cell);
            int radius = Mathf.Max(HorizonPageRadius, proxyRadius / RavineHorizonWire.PageCells + 1);
            if (selectedHorizonPage == pageKey && selectedHorizonRadius == radius) return;
            retiredHorizon.Clear();
            foreach (var pair in residentHorizon)
            {
                if (Distance(pageKey, pair.Key) <= radius) continue;
                retiredHorizon.Add(pair.Key);
                DropHorizonPage(pair.Value);
            }
            foreach (Vector2Int key in retiredHorizon) residentHorizon.Remove(key);

            nearestHorizon.Clear();
            foreach (var pair in horizonIndex)
            {
                if (Distance(pageKey, pair.Key) > radius) continue;
                if (!residentHorizon.TryGetValue(pair.Key, out HorizonPage page))
                {
                    page = new HorizonPage { Key = pair.Key, Descriptor = pair.Value };
                    residentHorizon.Add(pair.Key, page);
                }
                nearestHorizon.Add(page);
            }
            nearestHorizon.Sort((a, b) =>
            {
                int rank = Distance(pageKey, a.Key).CompareTo(Distance(pageKey, b.Key));
                if (rank != 0) return rank;
                int x = a.Key.x.CompareTo(b.Key.x);
                return x != 0 ? x : a.Key.y.CompareTo(b.Key.y);
            });
            selectedHorizonPage = pageKey;
            selectedHorizonRadius = radius;
        }

        private void AdvanceHorizon()
        {
            ApplyHorizonPages();
            if (!HasHorizon) return;
            int limit = Mathf.Max(1, MaxHorizonReads);
            foreach (HorizonPage page in nearestHorizon)
            {
                if (horizonReads.Count >= limit) break;
                if (page.Surface != null || page.Busy || page.Failed) continue;
                QueueHorizon(page);
            }
        }

        private void QueueHorizon(HorizonPage page)
        {
            HorizonDescriptor descriptor = page.Descriptor;
            int vertices = horizon.vertices.Length, limit = Mathf.Max(1, MaxHorizonCrownsPerPage);
            float size = manifest.cellSizeM;
            var token = cancellation.Token;
            var task = Task.Run(() =>
            {
                try
                {
                    return new HorizonDecode { Children = RavineHorizonWire.ReadPage(descriptor.Path, descriptor.Children,
                        vertices, size, limit, token) };
                }
                catch (Exception error) { return new HorizonDecode { Error = error }; }
            });
            page.Busy = true;
            horizonReads.Add(new HorizonRead { Page = page, Work = task });
        }

        private void ApplyHorizonPages()
        {
            int changes = 0, limit = Mathf.Max(1, MaxHorizonPageChangesPerFrame);
            for (int i = 0; i < horizonReads.Count;)
            {
                HorizonRead read = horizonReads[i];
                HorizonPage page = read.Page;
                bool wanted = residentHorizon.TryGetValue(page.Key, out HorizonPage current) && current == page;
                if (!read.Work.IsCompleted || (wanted && changes >= limit)) { i++; continue; }
                horizonReads.RemoveAt(i);
                page.Busy = false;
                if (!wanted) continue;
                changes++;
                try
                {
                    HorizonDecode decoded = read.Work.GetAwaiter().GetResult();
                    if (decoded.Error != null) throw decoded.Error;
                    BuildHorizonPage(page, decoded.Children);
                }
                catch (Exception error)
                {
                    page.Failed = true;
                    Debug.LogError($"GAM3RAVINE: horizon page {page.Key} failed: {error.Message}", this);
                }
            }
        }

        private void BuildHorizonPage(HorizonPage page, RavineHorizonWire.Child[] children)
        {
            page.Children = new Vector2Int[children.Length];
            page.CrownOffsets = new int[children.Length + 1];
            for (int i = 0; i < children.Length; i++)
            {
                page.Children[i] = new Vector2Int(children[i].X, children[i].Z);
                page.CrownOffsets[i + 1] = page.CrownOffsets[i] + children[i].Crowns.Length;
            }
            page.CrownMatrices = new Matrix4x4[page.CrownOffsets[children.Length]];
            bool hasCrowns = false;
            for (int i = 0; i < children.Length; i++)
            {
                if (children[i].Crowns.Length == 0) continue;
                DrawBatch batch = BuildBatches(page.Children[i], children[i].Crowns)[0];
                batch.Matrices.CopyTo(page.CrownMatrices, page.CrownOffsets[i]);
                if (hasCrowns) page.CrownBounds.Encapsulate(batch.Bounds);
                else page.CrownBounds = batch.Bounds;
                hasCrowns = true;
            }
            var water = streamWater ? new RavineWaterMesh(waterLevel) : null;
            var waterStarts = streamWater ? new int[children.Length + 1] : null;
            Mesh surface = RavineHorizonMesh.Build(horizon, children, page.Key, manifest.cellSizeM,
                manifest.terrainMaxM - manifest.terrainMinM, out page.SubMeshRanges, out page.Ranges, water, waterStarts);
            try
            {
                BuildHorizonWater(page, water, waterStarts);
                page.Surface = surface;
            }
            catch
            {
                Destroy(surface);
                throw;
            }
        }

        private bool CoveredByNearerTile(Vector2Int key) => live.TryGetValue(key, out Cell cell) &&
            (cell.Fine != null || cell.ProxySurface != null);

        private bool HasPublishedHorizonCell(Vector2Int key) =>
            residentHorizon.TryGetValue(HorizonPageKey(key), out HorizonPage page) && page.Surface != null;

        private void SubmitHorizon()
        {
            HorizonLoadedPageCount = HorizonCellCount = HorizonCrownCount = HorizonTerrainBatchCount = HorizonCrownBatchCount = 0;
            foreach (HorizonPage page in nearestHorizon)
            {
                if (page.Surface == null) continue;
                HorizonLoadedPageCount++;
                int first = -1;
                for (int i = 0; i <= page.Children.Length; i++)
                {
                    bool visible = i < page.Children.Length && !CoveredByNearerTile(page.Children[i]);
                    if (visible)
                    {
                        if (first < 0) first = i;
                    }
                    else if (first >= 0)
                    {
                        SubmitHorizonRange(page, first, i - 1);
                        first = -1;
                    }
                }
            }
        }

        private void SubmitHorizonRange(HorizonPage page, int first, int last)
        {
            int start = page.CrownOffsets[first], count = page.CrownOffsets[last + 1] - start;
            HorizonCellCount += last - first + 1;
            HorizonCrownCount += count;
            PaletteEntry crown = Palette[RavineHorizonWire.CrownPalette];
            HorizonCrownBatchCount += ((count + InstanceBatchLimit - 1) / InstanceBatchLimit) * crown.Materials.Length;
            int cells = RavineHorizonWire.PageCells;
            var origin = worldOrigin + new Vector3((long)page.Key.x * cells * manifest.cellSizeM,
                manifest.terrainMinM, (long)page.Key.y * cells * manifest.cellSizeM);
            for (int begin = first; begin <= last;)
            {
                int end = last;
                while (page.SubMeshRanges[begin, end] == 0) end--;
                HorizonTerrainBatchCount++;
                if (hasGraphics)
                {
                    int terrainGroup = page.SubMeshRanges[begin, end] - 1;
                    DrawHorizonTerrain(page, terrainGroup, origin);
                    int waterGroup = page.WaterGroups?[terrainGroup] ?? 0;
                    if (waterGroup > 0) DrawWater(page.Water, origin, waterGroup - 1, page.WaterRanges[waterGroup - 1]);
                }
                begin = end + 1;
            }
            if (hasGraphics && count > 0)
                DrawInstanceRange(crown, page.CrownMatrices, page.CrownBounds, start, count, false, false);
        }

        private void DrawHorizonTerrain(HorizonPage page, int range, Vector3 origin)
        {
            Bounds bounds = page.Ranges[range];
            bounds.center += origin;
            var material = new RenderParams(horizonMaterial) { layer = gameObject.layer, worldBounds = bounds,
                matProps = horizonCoverProperties,
                receiveShadows = false, shadowCastingMode = ShadowCastingMode.Off };
            Graphics.RenderMesh(material, page.Surface, range, Matrix4x4.Translate(origin));
        }

        private void DisableHorizon()
        {
            foreach (HorizonPage page in residentHorizon.Values)
                DropHorizonPage(page);
            residentHorizon.Clear();
            nearestHorizon.Clear();
            horizonIndex.Clear();
            if (generatedHorizonMaterial != null) Destroy(generatedHorizonMaterial);
            generatedHorizonMaterial = horizonMaterial = null;
            horizon = null;
            selectedHorizonPage = null;
            HorizonLoadedPageCount = HorizonCellCount = HorizonCrownCount = HorizonTerrainBatchCount = HorizonCrownBatchCount = 0;
        }

        private void DropHorizonPage(HorizonPage page)
        {
            if (page.Surface != null) Destroy(page.Surface);
            if (page.Water != null) Destroy(page.Water);
        }
    }
}
