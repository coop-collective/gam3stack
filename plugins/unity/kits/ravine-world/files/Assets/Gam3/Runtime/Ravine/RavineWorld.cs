using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    [DisallowMultipleComponent]
    public sealed partial class RavineWorld : MonoBehaviour
    {
        private static readonly int ProxyControlId = Shader.PropertyToID("_RavineControl");
        private const int InstanceBatchLimit = 511;
        private const int SubcanopySlot = 1;
        public const int ShrubSlot = RavineWire.ShrubSlot;
        public const int CrownSlot = RavineHorizonWire.CrownPalette;
        public const int GroundCoverSlot = RavineWire.GroundCoverSlot;
        public const int VineSlot = RavineWire.VineSlot;

        [Serializable]
        public sealed class PaletteEntry
        {
            public Mesh Mesh;
            public Material[] Materials;
            public bool CastShadows = true;
            public Matrix4x4 MeshToPlacement = Matrix4x4.identity;
        }

        public string PackDirectory = "Gam3Ravine";
        public Transform View;
        public Material CoarseTerrainMaterial;
        public Material FineTerrainMaterial;
        public TerrainLayer[] TerrainLayers = Array.Empty<TerrainLayer>();
        public bool RiverbedFollowsWater;
        public PaletteEntry[] Palette = new PaletteEntry[RavineWire.PaletteCount];
        public PaletteEntry MediumGround;
        public PaletteEntry SlopeGround;
        public PaletteEntry BankShrub;
        public PaletteEntry MediumBankShrub;
        public PaletteEntry Ivy;
        public bool SpatialFineGrass;
        public bool TightFineUnderstoryBounds;
        [Min(0)] public int FineRadius = 2;
        [Min(0)] public int ProxyRadius = 8;
        [Min(1)] public int MaxReads = 4;
        [Min(1)] public int MaxCellChangesPerFrame = 2;
        [Min(1)] public int MaxInstancesPerCell = 262144;

        public bool CenterReady => center.HasValue && live.TryGetValue(center.Value, out var cell) && cell.Fine != null;
        public bool WindowReady => CenterReady && CellsReady;
        internal bool RouteSelectionReady => center.HasValue && CellsReady && HorizonReady &&
            PendingReadCount == 0 && HorizonPendingReadCount == 0;

        internal (int checkedCells, int missing) RouteObserverTerrain()
        {
            if (!center.HasValue) return default;
            int checkedCells = 0, missing = 0;
            Vector2Int focus = center.Value;
            for (int z = -1; z <= 1; z++)
            {
                for (int x = -1; x <= 1; x++)
                {
                    var key = new Vector2Int(focus.x + x, focus.y + z);
                    if (!index.ContainsKey(key)) continue;
                    checkedCells++;
                    if (!CoveredByNearerTile(key) && !HasPublishedHorizonCell(key)) missing++;
                }
            }
            return (checkedCells, missing);
        }

        private bool CellsReady
        {
            get
            {
                foreach (Cell cell in nearest)
                    if (cell.ProxySurface == null || (cell.WantsFine && cell.Fine == null)) return false;
                return true;
            }
        }
        public int ResidentCellCount => live.Count;
        public int PendingReadCount => reads.Count;
        public int FineCellCount { get; private set; }
        public int ProxyCellCount { get; private set; }
        public int SubmittedInstanceCount { get; private set; }

        [Serializable] private sealed class Manifest
        {
            public string format = null;
            public string mediumTerrain = null;
            public string mediumGround = null;
            public string shrubVariants = null;
            public string vineVariants = null;
            public float cellSizeM = 0, terrainMinM = 0, terrainMaxM = 0, waterM = float.NaN;
            public int heightGridSize = 0;
            public Descriptor[] cells = null;
        }

        [Serializable] private sealed class Descriptor
        {
            public int x = 0, z = 0;
            public string height, objects, proxy;
            [NonSerialized] public byte[] refinementSpans;
        }

        private sealed class DrawBatch
        {
            public PaletteEntry Entry;
            public Matrix4x4[] Matrices;
            public Bounds Bounds;
            public Bounds[] SubmissionBounds;
            public ClosePlacement[] ClosePlacements;
            public List<int> SuppressedCards;
            public int Slot;
        }

        private sealed class Cell
        {
            public Vector2Int Key;
            public Descriptor Descriptor;
            public bool WantsFine, Busy, ProxyFailed, FineFailed;
            public Mesh ProxySurface;
            public Mesh FineWater, ProxyWater;
            public Texture2D ProxyControl;
            public MaterialPropertyBlock ProxyProperties;
            public DrawBatch[] ProxyBatches, FineBatches;
            public Terrain Fine;
        }

        private sealed class Decoded
        {
            public float[,] Heights;
            public bool[,] ShorelinePatches;
            public bool[,] LandmarkPatches;
            public RavineWaterMesh FineWater;
            public RavineWire.Instance[] Instances;
            public DrawBatch[] Batches;
            public int[][,] DetailCounts;
            public Exception Error;
        }

        // Main-thread snapshot of everything BuildBatches reads, so a worker can build the matrices.
        private sealed class BatchPlan
        {
            public PaletteEntry[] Entries;
            public Bounds[] MeshBounds;
            public Matrix4x4[] Poses;
            public float[] Radius;
            public bool[] CloseSlot;
            public bool Fine, KeepClose, BankShrubs, IvyVines, Graphics, TightUnderstory;
            public double? SplitM;
            public int BankBatch, IvyBatch;
            public Vector3 Origin;
            public float WorldOriginY;
        }

        private sealed class Read
        {
            public Cell Cell;
            public bool Fine;
            public Task<Decoded> Work;
        }

        private readonly Dictionary<Vector2Int, Descriptor> index = new Dictionary<Vector2Int, Descriptor>();
        private readonly Dictionary<Vector2Int, Cell> live = new Dictionary<Vector2Int, Cell>();
        private readonly List<Cell> nearest = new List<Cell>();
        private readonly List<Vector2Int> retired = new List<Vector2Int>();
        private readonly List<Read> reads = new List<Read>();
        private Vector2Int? center;
        private Manifest manifest;
        private CancellationTokenSource cancellation;
        private Vector3 worldOrigin;
        private int selectedFineRadius, selectedProxyRadius;
        private Vector2 dampBand;
        private bool neighborsDirty, hasGraphics, useProxyControl;
        private double? bankShrubSplitM;
        private bool UsesSlopedGround => manifest?.mediumGround == RavineWire.SlopeGroundFormat;
        private bool UsesBankShrubs => manifest?.shrubVariants == RavineWire.BankShrubFormat;
        private bool UsesIvy => manifest?.vineVariants == RavineWire.IvyVineFormat;

        private void OnEnable()
        {
            try
            {
                ValidatePalette();
                ConfigureCloseFoliage();
                hasGraphics = SystemInfo.graphicsDeviceType != GraphicsDeviceType.Null;
                useProxyControl = TerrainLayers.Length > 0 && CoarseTerrainMaterial.HasProperty(ProxyControlId) &&
                    (!CoarseTerrainMaterial.HasProperty(FlatTerrainId) || CoarseTerrainMaterial.GetFloat(FlatTerrainId) < .5f);
                if (hasGraphics && !SystemInfo.supportsInstancing)
                    throw new InvalidOperationException("This device does not support the GPU instancing used by ravine.");
                if (View == null && Camera.main != null) View = Camera.main.transform;
                if (View == null) throw new InvalidOperationException("Assign the ravine view transform or tag a MainCamera.");
                string directory = RavineWire.Inside(Application.streamingAssetsPath, PackDirectory);
                string json = File.ReadAllText(Path.Combine(directory, "world.json"));
                manifest = new Manifest();
                JsonUtility.FromJsonOverwrite(json, manifest);
                if (manifest.format != RavineWire.Format || !ValidGrid(manifest) ||
                    manifest.cells == null || manifest.cells.Length == 0)
                    throw new InvalidDataException("Ravine manifest has an invalid format, grid or empty cell list.");
                if (UsesSlopedGround) ValidateOptionalEntry(SlopeGround, "Ravine sloped ground cover");
                if (UsesBankShrubs)
                {
                    bankShrubSplitM = RavineWire.ReadBankShrubSplit(json);
                    ValidateOptionalEntry(BankShrub, "Ravine bank shrub");
                    ValidateOptionalEntry(MediumBankShrub, "Ravine medium bank shrub");
                }
                if (UsesIvy) ValidateOptionalEntry(Ivy, "Ravine wall ivy");

                dampBand = new Vector2(.14f, .36f);
                if (RiverbedFollowsWater && RavineWire.Finite(manifest.waterM))
                {
                    float waterFromBase = manifest.waterM - manifest.terrainMinM;
                    dampBand = (Vector2.one * waterFromBase + new Vector2(.2f, 4.7f)) /
                        (manifest.terrainMaxM - manifest.terrainMinM);
                }
                byte[][] refinements = RavineWire.ReadMediumRefinements(json, manifest.cells.Length, manifest.cellSizeM,
                    manifest.heightGridSize, manifest.mediumTerrain);
                for (int i = 0; i < manifest.cells.Length; i++)
                {
                    Descriptor entry = manifest.cells[i];
                    if (entry == null) throw new InvalidDataException("Ravine manifest has an empty cell entry.");
                    entry.refinementSpans = refinements?[i];
                    entry.height = RavineWire.Inside(directory, entry.height);
                    entry.objects = RavineWire.Inside(directory, entry.objects);
                    entry.proxy = RavineWire.Inside(directory, entry.proxy);
                    var coordinate = new Vector2Int(entry.x, entry.z);
                    if (index.ContainsKey(coordinate)) throw new InvalidDataException($"Duplicate ravine cell {coordinate}.");
                    index.Add(coordinate, entry);
                }

                worldOrigin = transform.position;
                ConfigureTerrainCover(json, directory);
                ConfigureWater();
                if (json.IndexOf("\"horizon\"", StringComparison.Ordinal) >= 0)
                    ConfigureHorizon(json, directory);
                ConfigureSkyline(json, directory);
                cancellation = new CancellationTokenSource();
            }
            catch (Exception error)
            {
                Debug.LogError($"GAM3RAVINE: {error.Message}", this);
                enabled = false;
            }
        }

        static bool ValidGrid(Manifest value)
        {
            int side = value.heightGridSize - 1;
            return side >= 32 && side <= 4096 && (side & (side - 1)) == 0 &&
                RavineWire.Finite(value.cellSizeM) && value.cellSizeM > 0 && RavineWire.Finite(value.terrainMinM) &&
                RavineWire.Finite(value.terrainMaxM - value.terrainMinM) && value.terrainMaxM > value.terrainMinM;
        }

        private void ValidatePalette()
        {
            if (Palette == null || Palette.Length != RavineWire.PaletteCount || CoarseTerrainMaterial == null)
                throw new InvalidOperationException("Configure seven ravine palette entries and a coarse terrain material.");
            for (int i = 0; i < Palette.Length; i++)
                ValidateEntry(Palette[i], $"Ravine palette entry {i}");
            ValidateOptionalEntry(SkylineCanopy, "Ravine skyline canopy");
            ValidateOptionalEntry(MediumGround, "Ravine medium ground cover");
            if (TerrainLayers == null || TerrainLayers.Length > 3)
                throw new InvalidOperationException("Ravine terrain uses up to three layers: ground, rock and damp cover.");
            foreach (TerrainLayer layer in TerrainLayers)
                if (layer == null) throw new InvalidOperationException("Ravine terrain layers cannot be empty entries.");
        }

        private static void ValidateOptionalEntry(PaletteEntry entry, string label)
        {
            // Unity can deserialize an absent inline entry as an empty object.
            if (entry != null && (entry.Mesh != null || entry.Materials?.Length > 0)) ValidateEntry(entry, label);
        }

        private static void ValidateEntry(PaletteEntry entry, string label)
        {
            if (entry == null || entry.Mesh == null || entry.Materials == null ||
                entry.Materials.Length != entry.Mesh.subMeshCount || entry.Materials.Length == 0)
                throw new InvalidOperationException($"{label} needs a mesh and one material per submesh.");
            foreach (Material material in entry.Materials)
                if (material == null || !material.enableInstancing)
                    throw new InvalidOperationException($"{label} needs instancing enabled on each material.");
        }

        private void Update()
        {
            if (manifest == null || View == null) return;
            Vector3 position = View.position - worldOrigin;
            var coordinate = new Vector2Int(Mathf.FloorToInt(position.x / manifest.cellSizeM),
                Mathf.FloorToInt(position.z / manifest.cellSizeM));
            int fineRadius = Mathf.Max(0, FineRadius), proxyRadius = Mathf.Max(fineRadius, ProxyRadius);
            if (!center.HasValue || coordinate != center.Value ||
                fineRadius != selectedFineRadius || proxyRadius != selectedProxyRadius)
            {
                center = coordinate;
                selectedFineRadius = fineRadius;
                selectedProxyRadius = proxyRadius;
                SelectCells(coordinate, fineRadius, proxyRadius);
            }
            SelectHorizon(coordinate, proxyRadius);

            ApplyCompleted();
            FillReads();
            AdvanceHorizon();
            if (neighborsDirty) RefreshNeighbors();
            SelectCloseFoliage(View.position);
            Submit();
            SubmitCloseFoliage();
            SubmitHorizon();
            SubmitSkyline();
        }

        private void SelectCells(Vector2Int coordinate, int fineRadius, int proxyRadius)
        {
            retired.Clear();
            foreach (var pair in live)
            {
                if (Distance(coordinate, pair.Key) > proxyRadius)
                {
                    retired.Add(pair.Key);
                    DropFine(pair.Value);
                    DropProxy(pair.Value);
                }
            }
            foreach (var key in retired) live.Remove(key);
            nearest.Clear();
            for (int z = -proxyRadius; z <= proxyRadius; z++)
            {
                for (int x = -proxyRadius; x <= proxyRadius; x++)
                {
                    var key = new Vector2Int(coordinate.x + x, coordinate.y + z);
                    if (!index.TryGetValue(key, out Descriptor descriptor)) continue;
                    if (!live.TryGetValue(key, out Cell cell))
                    {
                        cell = new Cell { Key = key, Descriptor = descriptor };
                        live.Add(key, cell);
                    }
                    cell.WantsFine = Distance(coordinate, key) <= fineRadius;
                    if (!cell.WantsFine) DropFine(cell);
                    nearest.Add(cell);
                }
            }
            nearest.Sort((a, b) =>
            {
                int rank = Distance(coordinate, a.Key).CompareTo(Distance(coordinate, b.Key));
                if (rank != 0) return rank;
                int x = a.Key.x.CompareTo(b.Key.x);
                return x != 0 ? x : a.Key.y.CompareTo(b.Key.y);
            });
        }

        static long Distance(Vector2Int a, Vector2Int b) => Math.Max(Math.Abs((long)a.x - b.x), Math.Abs((long)a.y - b.y));

        private void FillReads()
        {
            int limit = Mathf.Max(1, MaxReads);
            foreach (Cell cell in nearest)
            {
                if (reads.Count >= limit) break;
                if (cell.Busy) continue;
                if (cell.ProxySurface == null)
                {
                    if (!cell.ProxyFailed) Queue(cell, false);
                }
                else if (cell.WantsFine && cell.Fine == null && !cell.FineFailed) Queue(cell, true);
            }
        }

        private void Queue(Cell cell, bool fine)
        {
            var descriptor = cell.Descriptor;
            int samples = manifest.heightGridSize;
            float size = manifest.cellSizeM;
            float range = manifest.terrainMaxM - manifest.terrainMinM;
            float localWater = waterLevel, waterHeight = localWater / range;
            bool clipFineWater = fine && streamWater;
            bool slopeGround = !fine && UsesSlopedGround;
            bool bankShrubs = UsesBankShrubs;
            bool ivyVines = UsesIvy;
            bool orderGrass = fine && hasGraphics && SpatialFineGrass && closeSlots?[GroundCoverSlot] == null;
            int limit = Mathf.Max(1, MaxInstancesPerCell);
            var token = cancellation.Token;
            BatchPlan plan = PlanBatches(cell.Key, fine, bankShrubs, bankShrubSplitM, ivyVines);
            DetailPlan detail = fine ? PlanGroundDetail(new Vector2(cell.Key.x * size, cell.Key.y * size)) : null;
            var work = Task.Run(() =>
            {
                try
                {
                    float[,] heights = RavineWire.ReadHeights(descriptor.height, samples, token);
                    var instances = RavineWire.ReadInstances(fine ? descriptor.objects : descriptor.proxy,
                        size, limit, token, slopeGround, bankShrubs, ivyVines);
                    if (orderGrass) RavineGrassOrder.Apply(instances, size, InstanceBatchLimit, token);
                    token.ThrowIfCancellationRequested();
                    DrawBatch[] batches = BuildBatches(plan, instances);
                    return new Decoded
                    {
                        Batches = batches,
                        DetailCounts = detail != null ? ComputeGroundDetail(detail, heights, token) : null,
                        Heights = heights,
                        ShorelinePatches = fine ? null : RavineSurface.FindShorelinePatches(heights, waterHeight, token),
                        LandmarkPatches = fine ? null : RavineSurface.FindLandmarkPatches(instances, samples, size),
                        FineWater = clipFineWater ? RavineWaterMesh.ClipHeightfield(heights, size, range, localWater, token) : null,
                        Instances = instances
                    };
                }
                catch (Exception error) { return new Decoded { Error = error }; }
            });
            cell.Busy = true;
            reads.Add(new Read { Cell = cell, Fine = fine, Work = work });
        }

        private void ApplyCompleted()
        {
            int changes = 0, limit = Mathf.Max(1, MaxCellChangesPerFrame);
            for (int i = 0; i < reads.Count;)
            {
                Read read = reads[i];
                Cell cell = read.Cell;
                bool wanted = live.TryGetValue(cell.Key, out Cell current) && current == cell && (!read.Fine || cell.WantsFine);
                if (!read.Work.IsCompleted || (wanted && changes >= limit)) { i++; continue; }
                reads.RemoveAt(i);
                cell.Busy = false;
                if (!wanted) continue;
                changes++;
                try
                {
                    Decoded data = read.Work.GetAwaiter().GetResult();
                    if (data.Error != null) throw data.Error;
                    DrawBatch[] batches = data.Batches;
                    if (read.Fine)
                    {
                        var packOrigin = new Vector2(cell.Key.x * manifest.cellSizeM, cell.Key.y * manifest.cellSizeM);
                        TerrainData terrain = RavineSurface.BuildFine(data.Heights, manifest.cellSizeM,
                            manifest.terrainMaxM - manifest.terrainMinM, paintedFineLayers ?? TerrainLayers, dampBand,
                            finePaintGroundCover, packOrigin, manifest.waterM - manifest.terrainMinM, finePaintMossCover,
                            paintedFineMossLayers);
                        ApplyGroundDetail(terrain, data.DetailCounts);
                        GameObject tile = null;
                        Mesh water = null;
                        try
                        {
                            water = BuildCellWater(cell, data.FineWater, "fine");
                            tile = Terrain.CreateTerrainGameObject(terrain);
                            tile.name = $"Ravine {cell.Key.x},{cell.Key.y}";
                            tile.layer = gameObject.layer;
                            tile.transform.SetParent(transform, true);
                            tile.transform.position = TileOrigin(cell.Key);
                            cell.Fine = tile.GetComponent<Terrain>();
                            cell.Fine.allowAutoConnect = false;
                            cell.Fine.drawInstanced = true;
                            if (FineTerrainMaterial != null) cell.Fine.materialTemplate = FineTerrainMaterial;
                            if (fineCoverProperties != null) cell.Fine.SetSplatMaterialPropertyBlock(fineCoverProperties);
                            ConfigureGroundDetail(cell.Fine);
                            cell.FineBatches = batches;
                            cell.FineWater = water;
                            neighborsDirty = true;
                        }
                        catch
                        {
                            if (water != null) Destroy(water);
                            if (cell.Fine != null) DropFine(cell);
                            else
                            {
                                if (tile != null) Destroy(tile);
                                Destroy(terrain);
                            }
                            throw;
                        }
                    }
                    else
                    {
                        ApplyProxySurface(cell, data.Heights, data.ShorelinePatches, data.LandmarkPatches);
                        cell.ProxyBatches = batches;
                    }
                }
                catch (Exception error)
                {
                    if (read.Fine) cell.FineFailed = true;
                    else cell.ProxyFailed = true;
                    Debug.LogError($"GAM3RAVINE: cell {cell.Key} {(read.Fine ? "fine" : "proxy")} failed: {error.Message}", this);
                }
            }
        }

        private void ApplyProxySurface(Cell cell, float[,] heights, bool[,] shoreline, bool[,] landmarks)
        {
            float range = manifest.terrainMaxM - manifest.terrainMinM;
            Mesh surface = null, water = null;
            Texture2D control = null;
            try
            {
                var clipped = streamWater ? new RavineWaterMesh(waterLevel) : null;
                surface = RavineSurface.BuildProxy(heights, manifest.cellSizeM, range, shoreline, clipped, landmarks,
                    cell.Descriptor.refinementSpans);
                water = BuildCellWater(cell, clipped, "proxy");
                MaterialPropertyBlock properties = null;
                if (useProxyControl)
                {
                    control = RavineSurface.BuildProxyControl(heights, manifest.cellSizeM, range, TerrainLayers.Length, dampBand);
                    properties = new MaterialPropertyBlock();
                    properties.SetTexture(ProxyControlId, control);
                }
                BindTerrainCover(CoarseTerrainMaterial, ref properties);
                cell.ProxyProperties = properties;
                cell.ProxySurface = surface;
                cell.ProxyControl = control;
                cell.ProxyWater = water;
            }
            catch
            {
                if (surface != null) Destroy(surface);
                if (control != null) Destroy(control);
                if (water != null) Destroy(water);
                throw;
            }
        }

        private PaletteEntry EntryForBatch(int slot, bool fine, int ivyBatch)
        {
            if (slot == ivyBatch) return Ivy?.Mesh != null ? Ivy : Palette[VineSlot];
            if (slot >= Palette.Length)
            {
                if (!fine && MediumBankShrub?.Mesh != null) return MediumBankShrub;
                return BankShrub?.Mesh != null ? BankShrub : Palette[ShrubSlot];
            }
            if (fine || slot != GroundCoverSlot) return Palette[slot];
            if (UsesSlopedGround && SlopeGround?.Mesh != null) return SlopeGround;
            return MediumGround?.Mesh != null ? MediumGround : Palette[slot];
        }

        private BatchPlan PlanBatches(Vector2Int coordinate, bool fine, bool bankShrubs, double? splitM, bool ivyVines)
        {
            int bankBatch = Palette.Length;
            int ivyBatch = bankShrubs ? bankBatch + (splitM.HasValue ? 2 : 1) : bankBatch;
            int batchCount = ivyVines ? ivyBatch + 1 : ivyBatch;
            var plan = new BatchPlan
            {
                Entries = new PaletteEntry[batchCount], MeshBounds = new Bounds[batchCount], Poses = new Matrix4x4[batchCount],
                Radius = new float[batchCount], CloseSlot = new bool[Palette.Length],
                Fine = fine, KeepClose = fine && closeSlots != null, BankShrubs = bankShrubs, IvyVines = ivyVines,
                Graphics = hasGraphics, TightUnderstory = TightFineUnderstoryBounds, SplitM = splitM,
                BankBatch = bankBatch, IvyBatch = ivyBatch, Origin = TileOrigin(coordinate), WorldOriginY = worldOrigin.y,
            };
            for (int i = 0; i < Palette.Length; i++) plan.CloseSlot[i] = closeSlots?[i] != null;
            for (int i = 0; i < batchCount; i++)
            {
                PaletteEntry entry = EntryForBatch(i, fine, ivyBatch);
                Bounds meshBounds = entry.Mesh.bounds;
                // Older serialized previews have no imported model pose.
                Matrix4x4 pose = entry.MeshToPlacement.m33 == 0 ? Matrix4x4.identity : entry.MeshToPlacement;
                plan.Entries[i] = entry;
                plan.MeshBounds[i] = meshBounds;
                plan.Poses[i] = pose;
                Vector3 extent = meshBounds.extents;
                plan.Radius[i] = pose.MultiplyPoint3x4(meshBounds.center).magnitude +
                    pose.MultiplyVector(new Vector3(extent.x, 0, 0)).magnitude +
                    pose.MultiplyVector(new Vector3(0, extent.y, 0)).magnitude +
                    pose.MultiplyVector(new Vector3(0, 0, extent.z)).magnitude;
            }
            return plan;
        }

        private DrawBatch[] BuildBatches(Vector2Int coordinate, RavineWire.Instance[] instances, bool fine = false,
            bool bankShrubs = false, double? splitM = null, bool ivyVines = false) =>
            BuildBatches(PlanBatches(coordinate, fine, bankShrubs, splitM, ivyVines), instances);

        // Pure math over the plan: safe on a worker thread.
        private static DrawBatch[] BuildBatches(BatchPlan plan, RavineWire.Instance[] instances)
        {
            int bankBatch = plan.BankBatch, ivyBatch = plan.IvyBatch, batchCount = plan.Entries.Length;
            var groups = new List<Matrix4x4>[batchCount];
            var closeGroups = plan.KeepClose ? new List<ClosePlacement>[bankBatch] : null;
            var bounds = new Bounds[batchCount];
            Vector3 origin = plan.Origin;
            foreach (var item in instances)
            {
                var position = new Vector3(origin.x + item.X, plan.WorldOriginY + item.Y, origin.z + item.Z);
                int slot = item.Palette;
                int batch = item.BankShrub ? bankBatch : slot;
                if (item.BankShrub && plan.SplitM.HasValue && item.Y >= plan.SplitM.Value) batch++;
                if (item.IvyVine) batch = ivyBatch;
                float extent = item.Scale * plan.Radius[batch];
                var envelope = new Bounds(position, Vector3.one * (2 * extent));
                if (groups[batch] == null)
                {
                    groups[batch] = new List<Matrix4x4>();
                    bounds[batch] = envelope;
                }
                else bounds[batch].Encapsulate(envelope);
                Quaternion rotation = Quaternion.Euler(0, item.YawRadians * Mathf.Rad2Deg, 0);
                // Positive pack pitch raises local +Z, so rotate about local -X after yaw.
                if (item.PitchRadians != 0) rotation *= Quaternion.Euler(-item.PitchRadians * Mathf.Rad2Deg, 0, 0);
                Matrix4x4 placement = Matrix4x4.TRS(position, rotation, Vector3.one * item.Scale);
                groups[batch].Add(placement * plan.Poses[batch]);
                if (plan.KeepClose && batch < bankBatch && plan.CloseSlot[slot])
                {
                    if (closeGroups[slot] == null) closeGroups[slot] = new List<ClosePlacement>();
                    closeGroups[slot].Add(new ClosePlacement(position, item.YawRadians, item.Scale));
                }
            }
            var batches = new List<DrawBatch>();
            for (int i = 0; i < groups.Length; i++)
            {
                if (groups[i] == null) continue;
                int slot = i == ivyBatch ? VineSlot : i >= bankBatch ? ShrubSlot : i;
                Matrix4x4[] matrices = groups[i].ToArray();
                bool tightUnderstory = plan.TightUnderstory && (slot == SubcanopySlot || slot == ShrubSlot);
                batches.Add(new DrawBatch { Entry = plan.Entries[i], Matrices = matrices, Bounds = bounds[i], Slot = slot,
                    ClosePlacements = i < bankBatch ? closeGroups?[i]?.ToArray() : null,
                    SubmissionBounds = plan.Fine && plan.Graphics && (slot == GroundCoverSlot || tightUnderstory)
                        ? BuildSubmissionBounds(plan.MeshBounds[i], matrices) : null });
            }
            return batches.ToArray();
        }

        private static Bounds[] BuildSubmissionBounds(Bounds meshBounds, Matrix4x4[] matrices)
        {
            var bounds = new Bounds[(matrices.Length + InstanceBatchLimit - 1) / InstanceBatchLimit];
            Vector3 localMin = meshBounds.min, localMax = meshBounds.max;
            for (int chunk = 0; chunk < bounds.Length; chunk++)
            {
                Vector3 minimum = Vector3.positiveInfinity, maximum = Vector3.negativeInfinity;
                int start = chunk * InstanceBatchLimit, end = Math.Min(start + InstanceBatchLimit, matrices.Length);
                for (int index = start; index < end; index++)
                {
                    Matrix4x4 matrix = matrices[index];
                    // Project the box intervals through the same matrix used for this instance.
                    var x = new Vector3(matrix.m00, matrix.m10, matrix.m20);
                    var y = new Vector3(matrix.m01, matrix.m11, matrix.m21);
                    var z = new Vector3(matrix.m02, matrix.m12, matrix.m22);
                    var position = new Vector3(matrix.m03, matrix.m13, matrix.m23);
                    Vector3 xAtMin = x * localMin.x, xAtMax = x * localMax.x;
                    Vector3 yAtMin = y * localMin.y, yAtMax = y * localMax.y;
                    Vector3 zAtMin = z * localMin.z, zAtMax = z * localMax.z;
                    Vector3 low = Vector3.Min(xAtMin, xAtMax) + Vector3.Min(yAtMin, yAtMax) + Vector3.Min(zAtMin, zAtMax) + position;
                    Vector3 high = Vector3.Max(xAtMin, xAtMax) + Vector3.Max(yAtMin, yAtMax) + Vector3.Max(zAtMin, zAtMax) + position;
                    minimum = Vector3.Min(minimum, low);
                    maximum = Vector3.Max(maximum, high);
                }
                Vector3 center = minimum * .5f + maximum * .5f;
                bounds[chunk] = new Bounds { center = center, extents = new Vector3(
                    ConservativeExtent(center.x, minimum.x, maximum.x), ConservativeExtent(center.y, minimum.y, maximum.y),
                    ConservativeExtent(center.z, minimum.z, maximum.z)) };
            }
            return bounds;
        }

        private static float ConservativeExtent(float center, float minimum, float maximum)
        {
            float extent = Math.Max(center - minimum, maximum - center);
            // Bounds stores a float center and extent. Round outward if reconstruction missed an edge.
            if (center - extent > minimum || center + extent < maximum)
                extent = BitConverter.Int32BitsToSingle(BitConverter.SingleToInt32Bits(extent) + 1);
            return extent;
        }

        private Vector3 TileOrigin(Vector2Int key) => worldOrigin + new Vector3(key.x * manifest.cellSizeM,
            manifest.terrainMinM, key.y * manifest.cellSizeM);

        private void Submit()
        {
            FineCellCount = ProxyCellCount = SubmittedInstanceCount = SuppressedFineCardCount = 0;
            foreach (Cell cell in nearest)
            {
                if (cell.Fine != null)
                {
                    FineCellCount++;
                    if (hasGraphics || closeSlots != null) DrawFineInstances(cell.FineBatches);
                    if (hasGraphics && cell.FineWater != null) DrawWater(cell.FineWater, TileOrigin(cell.Key));
                }
                else if (cell.ProxySurface != null)
                {
                    ProxyCellCount++;
                    if (!hasGraphics) continue;
                    DrawInstances(cell.ProxyBatches);
                    Vector3 origin = TileOrigin(cell.Key);
                    Bounds bounds = cell.ProxySurface.bounds;
                    bounds.center += origin;
                    var material = new RenderParams(CoarseTerrainMaterial)
                    {
                        layer = gameObject.layer,
                        matProps = cell.ProxyProperties,
                        worldBounds = bounds,
                        receiveShadows = true,
                        shadowCastingMode = ShadowCastingMode.Off
                    };
                    Graphics.RenderMesh(material, cell.ProxySurface, 0, Matrix4x4.Translate(origin));
                    if (cell.ProxyWater != null) DrawWater(cell.ProxyWater, origin);
                }
            }
        }

        private void DrawInstances(DrawBatch[] batches)
        {
            foreach (DrawBatch batch in batches)
                DrawInstanceRange(batch.Entry, batch.Matrices, batch.Bounds, 0, batch.Matrices.Length,
                    batch.Entry.CastShadows, true);
        }

        private void DrawInstanceRange(PaletteEntry entry, Matrix4x4[] matrices, Bounds bounds, int first, int count,
            bool castShadows, bool receiveShadows, Bounds[] submissionBounds = null)
        {
            int limit = first + count;
            SubmittedInstanceCount += count;
            for (int sub = 0; sub < entry.Materials.Length; sub++)
            {
                var material = new RenderParams(entry.Materials[sub])
                {
                    layer = gameObject.layer,
                    worldBounds = bounds,
                    receiveShadows = receiveShadows,
                    shadowCastingMode = castShadows ? ShadowCastingMode.On : ShadowCastingMode.Off
                };
                for (int start = first; start < limit; start += InstanceBatchLimit)
                {
                    if (submissionBounds != null) material.worldBounds = submissionBounds[(start - first) / InstanceBatchLimit];
                    Graphics.RenderMeshInstanced(material, entry.Mesh, sub, matrices,
                        Mathf.Min(InstanceBatchLimit, limit - start), start);
                }
            }
        }

        private void RefreshNeighbors()
        {
            Terrain At(Vector2Int key) => live.TryGetValue(key, out Cell cell) ? cell.Fine : null;
            foreach (Cell cell in nearest)
            {
                if (cell.Fine == null) continue;
                Vector2Int key = cell.Key;
                cell.Fine.SetNeighbors(At(key + Vector2Int.left), At(key + Vector2Int.up),
                    At(key + Vector2Int.right), At(key + Vector2Int.down));
            }
            neighborsDirty = false;
        }

        private void DropFine(Cell cell)
        {
            if (cell.Fine == null) return;
            cell.Fine.gameObject.SetActive(false);
            Destroy(cell.Fine.terrainData);
            Destroy(cell.Fine.gameObject);
            if (cell.FineWater != null) Destroy(cell.FineWater);
            cell.Fine = null;
            cell.FineBatches = null;
            cell.FineWater = null;
            neighborsDirty = true;
        }

        private void DropProxy(Cell cell)
        {
            if (cell.ProxySurface != null) Destroy(cell.ProxySurface);
            if (cell.ProxyControl != null) Destroy(cell.ProxyControl);
            if (cell.ProxyWater != null) Destroy(cell.ProxyWater);
        }

        private void OnDisable()
        {
            cancellation?.Cancel();
            cancellation?.Dispose();
            cancellation = null;
            // Jobs already running hold their private input and participate in MaxReads until they finish.
            foreach (Cell cell in live.Values)
            {
                DropFine(cell);
                DropProxy(cell);
            }
            live.Clear();
            nearest.Clear();
            index.Clear();
            DisableCloseFoliage();
            DisableSkyline();
            DisableHorizon();
            DisableTerrainCover();
            center = null;
            manifest = null;
            bankShrubSplitM = null;
            FineCellCount = ProxyCellCount = SubmittedInstanceCount = 0;
        }
    }
}
