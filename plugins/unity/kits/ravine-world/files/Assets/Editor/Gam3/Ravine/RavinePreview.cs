using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace Gam3.Ravine
{
    public static class RavinePreview
    {
        private static readonly string[] Names = { "Canopy", "Subcanopy", "Shrub", "Ground", "Rock", "Vine", "Stand proxy" };
        private static readonly Color[] Colors = {
            new Color(.14f, .32f, .14f), new Color(.18f, .38f, .20f), new Color(.27f, .39f, .15f),
            new Color(.26f, .42f, .18f), new Color(.42f, .38f, .34f), new Color(.30f, .40f, .13f), new Color(.14f, .30f, .13f)
        };

        [Serializable] private sealed class Meta
        {
            public string format = null;
            public float cellSizeM = 0, waterM = float.NaN;
            public Cell[] cells = null;
            public Shot[] views = null;
            public HorizonInfo horizon = null;
            public SkylineInfo skyline = null;
            public CoverInfo groundCover = null, mossCover = null;
        }

        [Serializable] private sealed class Cell { public int x = 0, z = 0; }
        [Serializable] private sealed class Shot { public float[] eye = null, target = null; }
        [Serializable] private sealed class HorizonInfo { public int pageCells = 0; }
        [Serializable] private sealed class SkylineInfo { public string data = null; }
        [Serializable] private sealed class CoverInfo { public string file = null; }

        [Serializable] private sealed class Art
        {
            public ArtSlot[] palette = null;
            public string[] models = null;
            public string[] closeModels = null;
            public string mediumGroundModel = null;
            public string slopeGroundModel = null;
            public string bankShrubModel = null;
            public string mediumBankShrubModel = null;
            public string skylineCanopyModel = null;
            public string ivyModel = null;
            public RavineFbxArt.Source[] fbxMaterials = null;
            public RavineFbxArt.MaterialSet[] closeFbxMaterials = null;
            public RavineFbxArt.Source mediumGroundFbxMaterial = null;
            public RavineFbxArt.Source slopeGroundFbxMaterial = null;
            public RavineFbxArt.Source bankShrubFbxMaterial = null;
            public RavineFbxArt.Source mediumBankShrubFbxMaterial = null;
            public RavineFbxArt.Source skylineCanopyFbxMaterial = null;
            public RavineFbxArt.Source ivyFbxMaterial = null;
            public RavineSurfaceArt.Palette surfaces = null;
            public string coarseTerrain = null, fineTerrain = null, water = null;
            public string[] terrainLayers = null;
            public DetailArt[] groundDetails = null;
            public float groundDetailDistance = 0;
        }

        [Serializable] private sealed class DetailArt
        {
            public string model = null;
            public float densityPerM2 = 2, coverFloor = 1, minScale = .85f, maxScale = 1.15f;
        }

        [Serializable] private sealed class ArtSlot
        {
            public string asset = null, mesh = null;
            public string[] materials = null;
            public bool castShadows = false;
        }

        [MenuItem("Tools/Gam3/Create Ravine World Preview")]
        public static void Build()
        {
            Scene preview = default;
            string generated = null;
            bool saved = false;
            try
            {
                string pack = Arg("-gam3Pack") ?? "Gam3Ravine";
                if (Path.IsPathRooted(pack) || Array.IndexOf(pack.Split('/', '\\'), "..") >= 0)
                    throw new ArgumentException("-gam3Pack must be a directory relative to StreamingAssets.");
                string manifestPath = Path.Combine(Application.streamingAssetsPath, pack, "world.json");
                var meta = new Meta();
                JsonUtility.FromJsonOverwrite(File.ReadAllText(manifestPath), meta);
                if (meta.format != "gam3-ravine-v1" || meta.cells == null || meta.cells.Length == 0)
                    throw new InvalidDataException("Ravine pack format or cell list is invalid.");
                string artPath = Arg("-gam3Palette");
                Art art = LoadArt(artPath);
                int viewIndex = int.Parse(Arg("-gam3View") ?? "0", System.Globalization.CultureInfo.InvariantCulture);
                string scenePath = Arg("-gam3Scene") ?? "Assets/Gam3RavinePreview/Ravine.unity";
                if (!scenePath.StartsWith("Assets/", StringComparison.Ordinal) || !scenePath.EndsWith(".unity", StringComparison.Ordinal) ||
                    scenePath.Contains("\\") || Array.IndexOf(scenePath.Split('/'), "..") >= 0)
                    throw new ArgumentException("-gam3Scene must be Assets/.../Name.unity.");
                if (File.Exists(scenePath)) throw new IOException($"Scene already exists: {scenePath}. Choose a new preview path.");
                string sceneFolder = Path.GetDirectoryName(scenePath).Replace('\\', '/');
                Directory.CreateDirectory(sceneFolder);
                AssetDatabase.Refresh();
                generated = AssetDatabase.GenerateUniqueAssetPath(sceneFolder + "/" + Path.GetFileNameWithoutExtension(scenePath) + "Assets");
                if (string.IsNullOrEmpty(AssetDatabase.CreateFolder(sceneFolder, Path.GetFileName(generated))))
                    throw new IOException($"Could not create preview assets folder: {generated}");

                preview = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,
                    Application.isBatchMode ? NewSceneMode.Single : NewSceneMode.Additive);
                SceneManager.SetActiveScene(preview);
                var root = new GameObject("Ravine world");
                var world = root.AddComponent<RavineWorld>();
                world.PackDirectory = pack;
                world.SpatialFineGrass = Array.IndexOf(Environment.GetCommandLineArgs(), "-gam3SpatialFineGrass") >= 0;
                world.TightFineUnderstoryBounds = Array.IndexOf(Environment.GetCommandLineArgs(), "-gam3TightFineUnderstoryBounds") >= 0;
                var pipeline = GraphicsSettings.defaultRenderPipeline;
                bool requestCoverage = Array.IndexOf(Environment.GetCommandLineArgs(), "-gam3FoliageCoverage") >= 0;
                bool msaaCoverage = requestCoverage && pipeline == null && GraphicsSettings.currentRenderPipeline == null &&
                    ((art?.palette == null && art?.fbxMaterials != null) || art?.closeFbxMaterials != null ||
                        art?.mediumGroundFbxMaterial != null || art?.slopeGroundFbxMaterial != null ||
                        art?.bankShrubFbxMaterial != null || art?.mediumBankShrubFbxMaterial != null ||
                        art?.ivyFbxMaterial != null || art?.skylineCanopyFbxMaterial != null) &&
                    QualitySettings.antiAliasing > 1;
                if (requestCoverage && !msaaCoverage)
                    Debug.LogWarning("GAM3RAVINE: foliage coverage requires converted FBX materials and MSAA enabled in the Built-in quality level.");
                world.Palette = art?.palette != null ? ImportPalette(generated, art) : ImportModels(generated, artPath, art, msaaCoverage);
                if (art?.closeModels != null)
                    world.ClosePalette = ImportCloseModels(generated, artPath, art, msaaCoverage);
                if (!string.IsNullOrEmpty(art?.mediumGroundModel))
                    world.MediumGround = ImportModel(generated, artPath, RavineWorld.GroundCoverSlot, art.mediumGroundModel,
                        "MediumGround", msaaCoverage, art.mediumGroundFbxMaterial, null);
                if (!string.IsNullOrEmpty(art?.slopeGroundModel))
                    world.SlopeGround = ImportModel(generated, artPath, RavineWorld.GroundCoverSlot, art.slopeGroundModel,
                        "SlopeGround", msaaCoverage, art.slopeGroundFbxMaterial, null);
                if (!string.IsNullOrEmpty(art?.bankShrubModel))
                    world.BankShrub = ImportModel(generated, artPath, RavineWorld.ShrubSlot, art.bankShrubModel,
                        "BankShrub", msaaCoverage, art.bankShrubFbxMaterial, null);
                if (!string.IsNullOrEmpty(art?.mediumBankShrubModel))
                    world.MediumBankShrub = ImportModel(generated, artPath, RavineWorld.ShrubSlot, art.mediumBankShrubModel,
                        "MediumBankShrub", msaaCoverage, art.mediumBankShrubFbxMaterial, null);
                if (!string.IsNullOrEmpty(art?.skylineCanopyModel))
                    world.SkylineCanopy = ImportModel(generated, artPath, RavineWorld.CrownSlot, art.skylineCanopyModel,
                        "SkylineCanopy", msaaCoverage, art.skylineCanopyFbxMaterial, null);
                if (!string.IsNullOrEmpty(art?.ivyModel))
                    world.Ivy = ImportModel(generated, artPath, RavineWorld.VineSlot, art.ivyModel,
                        "Ivy", msaaCoverage, art.ivyFbxMaterial, null);
                if (art?.groundDetails != null && art.groundDetails.Length > 0)
                {
                    world.GroundDetails = ImportGroundDetails(generated, artPath, art.groundDetails);
                    if (art.groundDetailDistance > 0) world.GroundDetailDistance = art.groundDetailDistance;
                }
                world.FineTerrainMaterial = art?.fineTerrain != null ? Asset<Material>(art.fineTerrain) :
                    pipeline != null ? pipeline.defaultTerrainMaterial :
                    AssetDatabase.GetBuiltinExtraResource<Material>("Default-Terrain-Standard.mat");
                world.TerrainLayers = art?.surfaces != null ? RavineSurfaceArt.Import(art.surfaces, artPath, generated, meta.cellSizeM) :
                    art?.terrainLayers != null ? Array.ConvertAll(art.terrainLayers, Asset<TerrainLayer>) : GroundLayers(generated);
                world.RiverbedFollowsWater = art?.surfaces != null;
                bool stockGroundCover = pipeline == null && !string.IsNullOrEmpty(meta.groundCover?.file);
                bool stockMossCover = pipeline == null && !string.IsNullOrEmpty(meta.mossCover?.file);
                bool stockCover = stockGroundCover || stockMossCover;
                if (art?.fineTerrain == null && world.TerrainLayers.Length > 0)
                {
                    if (stockGroundCover)
                        world.FineGroundCoverLayer = RavineSurfaceArt.CreateGroundCoverLayer(world.TerrainLayers[0], generated);
                    if (stockMossCover)
                        world.FineMossCoverLayer = RavineSurfaceArt.CreateMossCoverLayer(
                            world.TerrainLayers[Mathf.Min(1, world.TerrainLayers.Length - 1)], generated);
                }
                if (art?.coarseTerrain != null)
                {
                    Material customCoarse = Asset<Material>(art.coarseTerrain);
                    world.CoarseTerrainMaterial = art.surfaces != null && RavineSurfaceArt.CanBindCoarse(customCoarse) ?
                        RavineSurfaceArt.CreateCoarse(world.TerrainLayers, meta.cellSizeM, generated, customCoarse) : customCoarse;
                }
                else if (art?.surfaces != null && pipeline == null)
                    world.CoarseTerrainMaterial = RavineSurfaceArt.CreateCoarse(world.TerrainLayers, meta.cellSizeM, generated);
                else if (stockCover)
                    world.CoarseTerrainMaterial = RavineSurfaceArt.CreateFlatCover("CoarseTerrain", new Color(.23f, .32f, .16f), generated);
                else
                {
                    world.CoarseTerrainMaterial = SaveMaterial(generated, "CoarseTerrain", new Color(.23f, .32f, .16f), false);
                    if (art?.surfaces != null)
                        Debug.LogWarning("GAM3RAVINE: supply coarseTerrain for textured distant tiles in this Scriptable Render Pipeline.");
                }
                bool hasHorizon = meta.horizon != null && meta.horizon.pageCells > 0;
                if (hasHorizon)
                    world.HorizonTerrainMaterial = stockCover ?
                        RavineSurfaceArt.CreateFlatCover("HorizonTerrain", new Color(.27f, .33f, .21f), generated) :
                        SaveMaterial(generated, "HorizonTerrain", new Color(.27f, .33f, .21f), false);

                var cameraObject = new GameObject("Ravine Camera", typeof(Camera), typeof(AudioListener)) { tag = "MainCamera" };
                var camera = cameraObject.GetComponent<Camera>();
                if (msaaCoverage)
                {
                    camera.renderingPath = RenderingPath.Forward;
                    camera.allowMSAA = true;
                }
                camera.nearClipPlane = .15f;
                camera.fieldOfView = 55;
                PlaceCamera(camera.transform, meta, viewIndex);
                camera.farClipPlane = hasHorizon ? HorizonFarClip(meta, camera.transform.position) : 2400;
                world.View = camera.transform;

                var sun = new GameObject("Sun", typeof(Light)).GetComponent<Light>();
                sun.type = LightType.Directional;
                sun.intensity = 1.35f;
                sun.shadows = LightShadows.Soft;
                sun.color = new Color(1f, .96f, .85f);
                sun.transform.rotation = Quaternion.Euler(48, -34, 0);
                RenderSettings.sun = sun;
                RenderSettings.ambientLight = new Color(.46f, .49f, .51f);
                RenderSettings.fog = true;
                RenderSettings.fogMode = FogMode.ExponentialSquared;
                RenderSettings.fogColor = new Color(.61f, .70f, .72f);
                RenderSettings.fogDensity = hasHorizon ? Mathf.Min(.0014f, 1.35f / camera.farClipPlane) : .0014f;
                if (float.IsFinite(meta.waterM))
                    world.WaterMaterial = art?.water == null ? SaveMaterial(generated, "Water", new Color(.16f, .33f, .33f), false) :
                        Asset<Material>(art.water);
                AssetDatabase.SaveAssets();
                if (!EditorSceneManager.SaveScene(preview, scenePath)) throw new IOException($"Could not save {scenePath}.");
                saved = true;
                Debug.Log($"GAM3RAVINE: preview={scenePath} pack={pack} cells={meta.cells.Length} view={viewIndex} art={(art == null ? "diagnostic" : "project")} textures={(art?.surfaces == null ? "project-or-default" : "shared")} horizon={hasHorizon} foliageCoverage={msaaCoverage}");
            }
            catch (Exception error)
            {
                if (!saved && preview.IsValid()) EditorSceneManager.CloseScene(preview, true);
                if (!saved && generated != null && AssetDatabase.IsValidFolder(generated)) AssetDatabase.DeleteAsset(generated);
                Debug.LogError("GAM3RAVINE: FAILED " + error);
                if (Application.isBatchMode) EditorApplication.Exit(1);
            }
        }

        public static void RunRoute()
        {
            string route = Arg("-gam3Route");
            if (string.IsNullOrEmpty(route) || !File.Exists(route))
                throw new FileNotFoundException("Pass an existing route JSON file with -gam3Route.", route);
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "-quit") >= 0)
                throw new InvalidOperationException("RunRoute must stay in Play mode. Pass --stay to unity_run.mjs.");
            string scene = Arg("-gam3Scene") ?? "Assets/Gam3RavinePreview/Ravine.unity";
            EditorSceneManager.OpenScene(scene);
            EditorApplication.EnterPlaymode();
        }

        static void PlaceCamera(Transform camera, Meta meta, int index)
        {
            if (meta.views != null && index >= 0 && index < meta.views.Length)
            {
                Shot shot = meta.views[index];
                if (shot?.eye?.Length == 3 && shot.target?.Length == 3)
                {
                    camera.position = ToVector(shot.eye);
                    Vector3 look = ToVector(shot.target) - camera.position;
                    if (look.sqrMagnitude > .01f) camera.rotation = Quaternion.LookRotation(look);
                    return;
                }
            }
            if (meta.views != null && meta.views.Length > 0) throw new ArgumentException("-gam3View must select a valid pack view.");
            Cell first = meta.cells[0];
            camera.position = new Vector3((first.x + .5f) * meta.cellSizeM, 45, (first.z + .35f) * meta.cellSizeM);
            camera.rotation = Quaternion.Euler(9, 26, 0);
        }

        static Vector3 ToVector(float[] values) => new Vector3(values[0], values[1], values[2]);

        static float HorizonFarClip(Meta meta, Vector3 eye)
        {
            float farthest = 0;
            float minX = float.PositiveInfinity, minZ = minX, maxX = float.NegativeInfinity, maxZ = maxX;
            bool entirePack = !string.IsNullOrEmpty(meta.skyline?.data);
            foreach (Cell cell in meta.cells)
            {
                float left = cell.x * meta.cellSizeM - eye.x, bottom = cell.z * meta.cellSizeM - eye.z;
                float dx = Mathf.Max(Mathf.Abs(left), Mathf.Abs(left + meta.cellSizeM));
                float dz = Mathf.Max(Mathf.Abs(bottom), Mathf.Abs(bottom + meta.cellSizeM));
                farthest = Mathf.Max(farthest, dx * dx + dz * dz);
                if (!entirePack) continue;
                minX = Mathf.Min(minX, left);
                minZ = Mathf.Min(minZ, bottom);
                maxX = Mathf.Max(maxX, left + meta.cellSizeM);
                maxZ = Mathf.Max(maxZ, bottom + meta.cellSizeM);
            }
            if (entirePack)
            {
                float width = maxX - minX, depth = maxZ - minZ;
                farthest = Mathf.Max(farthest, width * width + depth * depth);
            }
            return Mathf.Max(2400, Mathf.Sqrt(farthest) + 512);
        }

        static Art LoadArt(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            Art result = JsonUtility.FromJson<Art>(File.ReadAllText(path));
            if (result != null)
            {
                // JsonUtility constructs nested serializable objects even when their keys are absent.
                // A converted material always carries an RGBA factor, so treat any other entry as missing.
                result.mediumGroundFbxMaterial = Converted(result.mediumGroundFbxMaterial);
                result.slopeGroundFbxMaterial = Converted(result.slopeGroundFbxMaterial);
                result.bankShrubFbxMaterial = Converted(result.bankShrubFbxMaterial);
                result.mediumBankShrubFbxMaterial = Converted(result.mediumBankShrubFbxMaterial);
                result.skylineCanopyFbxMaterial = Converted(result.skylineCanopyFbxMaterial);
                result.ivyFbxMaterial = Converted(result.ivyFbxMaterial);
            }
            if (result == null || (result.palette != null && result.palette.Length != Names.Length) ||
                (result.models != null && result.models.Length != Names.Length) ||
                (result.closeModels != null && result.closeModels.Length != Names.Length))
                throw new InvalidDataException("Unity art palette and shared model lists require seven slots.");
            if (result.surfaces != null && result.terrainLayers != null)
                throw new InvalidDataException("Select either shared surfaces or native terrainLayers for the preview.");
            if (result.fbxMaterials != null && (result.models == null || result.fbxMaterials.Length != Names.Length))
                throw new InvalidDataException("Converted ravine art requires seven model and FBX material slots.");
            if (result.closeFbxMaterials != null && (result.closeModels == null || result.closeFbxMaterials.Length != Names.Length))
                throw new InvalidDataException("Converted close art requires seven model and FBX material slots.");
            if (result.mediumGroundFbxMaterial != null && string.IsNullOrEmpty(result.mediumGroundModel))
                throw new InvalidDataException("Converted medium ground cover requires a model and FBX material.");
            if (result.slopeGroundFbxMaterial != null && string.IsNullOrEmpty(result.slopeGroundModel))
                throw new InvalidDataException("Converted sloped ground cover requires a model and FBX material.");
            if (result.bankShrubFbxMaterial != null && string.IsNullOrEmpty(result.bankShrubModel))
                throw new InvalidDataException("Converted bank shrub art requires a model and FBX material.");
            if (result.mediumBankShrubFbxMaterial != null && string.IsNullOrEmpty(result.mediumBankShrubModel))
                throw new InvalidDataException("Converted medium bank shrub art requires a model and FBX material.");
            if (result.skylineCanopyFbxMaterial != null && string.IsNullOrEmpty(result.skylineCanopyModel))
                throw new InvalidDataException("Converted skyline canopy art requires a model and FBX material.");
            if (result.ivyFbxMaterial != null && string.IsNullOrEmpty(result.ivyModel))
                throw new InvalidDataException("Converted ivy art requires a model and FBX material.");
            return result;
        }

        static RavineFbxArt.Source Converted(RavineFbxArt.Source source) =>
            source?.baseColorFactor != null && source.baseColorFactor.Length > 0 ? source : null;

        static RavineWorld.PaletteEntry[] ImportPalette(string folder, Art art)
        {
            var entries = new RavineWorld.PaletteEntry[Names.Length];
            for (int i = 0; i < entries.Length; i++)
            {
                ArtSlot slot = art.palette[i] ?? throw new InvalidDataException($"Missing palette slot {i}.");
                Mesh mesh = null;
                foreach (UnityEngine.Object item in AssetDatabase.LoadAllAssetsAtPath(slot.asset))
                {
                    if (item is Mesh candidate && (string.IsNullOrEmpty(slot.mesh) || candidate.name == slot.mesh))
                    {
                        if (mesh != null) throw new InvalidDataException($"Select one named mesh in {slot.asset}.");
                        mesh = candidate;
                    }
                }
                if (mesh == null || slot.materials?.Length != mesh.subMeshCount)
                    throw new InvalidDataException($"Art slot {i} needs a matching mesh and one material for each submesh.");
                var materials = new Material[slot.materials.Length];
                for (int material = 0; material < materials.Length; material++)
                {
                    materials[material] = CopyMaterial(folder, $"Slot{i}-{material}", Asset<Material>(slot.materials[material]));
                }
                entries[i] = new RavineWorld.PaletteEntry { Mesh = mesh, Materials = materials, CastShadows = slot.castShadows };
            }
            return entries;
        }

        static RavineWorld.GroundDetailLayer[] ImportGroundDetails(string folder, string artPath, DetailArt[] details)
        {
            var layers = new RavineWorld.GroundDetailLayer[details.Length];
            for (int i = 0; i < details.Length; i++)
            {
                DetailArt detail = details[i];
                if (string.IsNullOrEmpty(detail?.model) || !(detail.densityPerM2 >= 0) || !(detail.coverFloor >= 0 && detail.coverFloor <= 1) ||
                    !(detail.minScale > 0) || !(detail.maxScale >= detail.minScale))
                    throw new InvalidDataException($"Ground detail {i} needs a model, a density, a cover floor in 0..1 and a scale range.");
                GameObject source = Asset<GameObject>(UnityAssetPath(RavineSurfaceArt.ResolvePath(artPath, detail.model)));
                MeshFilter[] filters = source.GetComponentsInChildren<MeshFilter>(true);
                if (filters.Length != 1 || filters[0].sharedMesh == null || !filters[0].TryGetComponent(out MeshRenderer renderer))
                    throw new InvalidDataException($"Ground detail {i} needs one MeshFilter and MeshRenderer: {detail.model}");
                // Terrain details draw the prototype's root mesh with GPU instancing.
                var root = new GameObject($"GroundDetail{i}", typeof(MeshFilter), typeof(MeshRenderer));
                try
                {
                    root.GetComponent<MeshFilter>().sharedMesh = filters[0].sharedMesh;
                    Material[] originals = renderer.sharedMaterials;
                    var materials = new Material[originals.Length];
                    for (int m = 0; m < materials.Length; m++) materials[m] = CopyMaterial(folder, $"GroundDetail{i}-{m}", originals[m]);
                    root.GetComponent<MeshRenderer>().sharedMaterials = materials;
                    GameObject prefab = PrefabUtility.SaveAsPrefabAsset(root, $"{folder}/GroundDetail{i}.prefab");
                    layers[i] = new RavineWorld.GroundDetailLayer
                    {
                        Prototype = prefab, DensityPerM2 = detail.densityPerM2, CoverFloor = detail.coverFloor,
                        MinScale = detail.minScale, MaxScale = detail.maxScale,
                    };
                }
                finally { UnityEngine.Object.DestroyImmediate(root); }
            }
            return layers;
        }

        static T Asset<T>(string path) where T : UnityEngine.Object => AssetDatabase.LoadAssetAtPath<T>(path) ??
            throw new FileNotFoundException($"Missing Unity {typeof(T).Name} asset: {path}");

        static Material CopyMaterial(string folder, string assetName, Material source)
        {
            if (source == null) throw new InvalidDataException($"Missing ravine material for {assetName}.");
            var copy = new Material(source) { enableInstancing = true };
            AssetDatabase.CreateAsset(copy, $"{folder}/{assetName}.mat");
            return copy;
        }

        static RavineWorld.PaletteEntry[] ImportModels(string folder, string artPath, Art art, bool msaaCoverage)
        {
            var entries = new RavineWorld.PaletteEntry[Names.Length];
            Material bark = null;
            for (int i = 0; i < entries.Length; i++)
            {
                string model = art?.models?[i];
                entries[i] = string.IsNullOrEmpty(model) ? DiagnosticEntry(folder, i, ref bark) :
                    ImportModel(folder, artPath, i, model, $"Slot{i}", msaaCoverage, art.fbxMaterials?[i], null);
            }
            return entries;
        }

        static RavineWorld.PaletteEntry[] ImportCloseModels(string folder, string artPath, Art art, bool msaaCoverage)
        {
            var entries = new RavineWorld.PaletteEntry[Names.Length];
            for (int i = 0; i < entries.Length; i++)
            {
                string model = art.closeModels[i];
                if (!string.IsNullOrEmpty(model))
                    entries[i] = ImportModel(folder, artPath, i, model, $"CloseSlot{i}", msaaCoverage, null,
                        art.closeFbxMaterials?[i]?.materials);
            }
            return entries;
        }

        static bool CastShadows(int slot) => slot == 0 || slot == 1 || slot == 4;

        static RavineWorld.PaletteEntry DiagnosticEntry(string folder, int slot, ref Material bark)
        {
            string name = Names[slot].Replace(" ", "-");
            Mesh mesh = RavinePreviewGeometry.Create(slot, name);
            AssetDatabase.CreateAsset(mesh, $"{folder}/{name}.asset");
            Material material = SaveMaterial(folder, name, Colors[slot], true);
            if (mesh.subMeshCount == 2 && bark == null)
                bark = SaveMaterial(folder, "Trunk", new Color(.26f, .20f, .13f), true);
            return new RavineWorld.PaletteEntry { Mesh = mesh,
                Materials = mesh.subMeshCount == 2 ? new[] { material, bark } : new[] { material },
                CastShadows = CastShadows(slot) };
        }

        internal static string UnityAssetPath(string fullPath)
        {
            string assetRoot = Path.GetFullPath("Assets") + Path.DirectorySeparatorChar;
            if (!fullPath.StartsWith(assetRoot, StringComparison.Ordinal))
                throw new InvalidDataException($"Copy the ravine asset into Assets before importing it: {fullPath}");
            return "Assets/" + fullPath.Substring(assetRoot.Length).Replace('\\', '/');
        }

        static RavineWorld.PaletteEntry ImportModel(string folder, string artPath, int slot, string model, string assetName,
            bool msaaCoverage, RavineFbxArt.Source fbx, RavineFbxArt.Source[] namedFbx)
        {
            string path = UnityAssetPath(RavineSurfaceArt.ResolvePath(artPath, model));
            GameObject prefab = Asset<GameObject>(path);
            MeshFilter[] filters = prefab.GetComponentsInChildren<MeshFilter>(true);
            if (filters.Length != 1 || filters[0].sharedMesh == null ||
                !filters[0].TryGetComponent(out MeshRenderer renderer) ||
                renderer.sharedMaterials.Length != filters[0].sharedMesh.subMeshCount)
                throw new InvalidDataException($"Ravine model slot {slot} needs one static MeshFilter with a material per submesh: {model}");
            MeshFilter filter = filters[0];
            Material[] originals = renderer.sharedMaterials;
            var materials = new Material[originals.Length];
            if (fbx != null || namedFbx != null)
            {
                int expected = namedFbx?.Length ?? 1;
                if (!path.EndsWith(".fbx", StringComparison.OrdinalIgnoreCase) || originals.Length != expected)
                    throw new InvalidDataException($"Converted ravine {assetName} requires an FBX with {expected} material(s).");
            }
            for (int i = 0; i < originals.Length; i++)
            {
                string materialAsset = $"{assetName}-{i}";
                RavineFbxArt.Source source = fbx;
                if (namedFbx != null)
                {
                    string name = originals[i] != null ? originals[i].name : null;
                    source = Array.Find(namedFbx, item => item != null && item.name == name)
                        ?? throw new InvalidDataException($"FBX submesh {materialAsset} has no converted material named {name}.");
                }
                materials[i] = source == null ? CopyMaterial(folder, materialAsset, originals[i]) :
                    RavineFbxArt.Import(source, artPath, folder, materialAsset, msaaCoverage);
            }
            return new RavineWorld.PaletteEntry { Mesh = filter.sharedMesh, Materials = materials,
                MeshToPlacement = filter.transform.localToWorldMatrix, CastShadows = CastShadows(slot) };
        }

        static Material SaveMaterial(string folder, string name, Color color, bool instancing)
        {
            Material pipelineDefault = GraphicsSettings.defaultRenderPipeline?.defaultMaterial;
            var material = pipelineDefault != null ? new Material(pipelineDefault) : new Material(Shader.Find("Standard"));
            material.name = name;
            material.color = color;
            material.enableInstancing = instancing;
            if (material.HasProperty("_Smoothness")) material.SetFloat("_Smoothness", .12f);
            if (material.HasProperty("_Glossiness")) material.SetFloat("_Glossiness", .12f);
            AssetDatabase.CreateAsset(material, $"{folder}/{name}.mat");
            return material;
        }

        static TerrainLayer[] GroundLayers(string folder)
        {
            var result = new TerrainLayer[3];
            Color[] colors = { new Color(.30f, .42f, .20f), new Color(.49f, .41f, .32f), new Color(.26f, .31f, .18f) };
            for (int i = 0; i < result.Length; i++)
            {
                const int width = 32;
                var texture = new Texture2D(width, width, TextureFormat.RGBA32, true, false);
                var colorsWithGrain = new Color[width * width];
                var random = new System.Random(12207 + i);
                for (int pixel = 0; pixel < colorsWithGrain.Length; pixel++)
                {
                    Color value = colors[i] * (0.84f + .22f * (float)random.NextDouble());
                    value.a = 0;
                    colorsWithGrain[pixel] = value;
                }
                texture.SetPixels(colorsWithGrain);
                texture.Apply(true);
                AssetDatabase.CreateAsset(texture, $"{folder}/Terrain{i}-color.asset");
                result[i] = new TerrainLayer { diffuseTexture = texture, tileSize = new Vector2(3f, 3f), smoothness = 0f };
                AssetDatabase.CreateAsset(result[i], $"{folder}/Terrain{i}.terrainlayer");
            }
            return result;
        }

        static string Arg(string key)
        {
            string[] arguments = Environment.GetCommandLineArgs();
            for (int i = 0; i + 1 < arguments.Length; i++)
                if (arguments[i] == key) return arguments[i + 1];
            return null;
        }
    }
}
