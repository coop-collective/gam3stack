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
        }

        [Serializable] private sealed class Cell { public int x = 0, z = 0; }
        [Serializable] private sealed class Shot { public float[] eye = null, target = null; }

        [Serializable] private sealed class Art
        {
            public ArtSlot[] palette = null;
            public string coarseTerrain = null, fineTerrain = null, water = null;
            public string[] terrainLayers = null;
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
                Meta meta = JsonUtility.FromJson<Meta>(File.ReadAllText(manifestPath));
                if (meta == null || meta.format != "gam3-ravine-v1" || meta.cells == null || meta.cells.Length == 0)
                    throw new InvalidDataException("Ravine pack format or cell list is invalid.");
                Art art = LoadArt(Arg("-gam3Palette"));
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
                world.Palette = art == null ? DiagnosticPalette(generated) : ImportPalette(generated, art);
                world.CoarseTerrainMaterial = art?.coarseTerrain != null ? Asset<Material>(art.coarseTerrain) :
                    SaveMaterial(generated, "CoarseTerrain", new Color(.23f, .32f, .16f), false);
                var pipeline = GraphicsSettings.defaultRenderPipeline;
                world.FineTerrainMaterial = art?.fineTerrain != null ? Asset<Material>(art.fineTerrain) :
                    pipeline != null ? pipeline.defaultTerrainMaterial :
                    AssetDatabase.GetBuiltinExtraResource<Material>("Default-Terrain-Standard.mat");
                world.TerrainLayers = art?.terrainLayers == null ? GroundLayers(generated) :
                    Array.ConvertAll(art.terrainLayers, Asset<TerrainLayer>);

                var cameraObject = new GameObject("Ravine Camera", typeof(Camera), typeof(AudioListener)) { tag = "MainCamera" };
                var camera = cameraObject.GetComponent<Camera>();
                camera.nearClipPlane = .15f;
                camera.farClipPlane = 2400;
                camera.fieldOfView = 59;
                PlaceCamera(camera.transform, meta, viewIndex);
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
                RenderSettings.fogDensity = .0014f;
                AddWater(meta, generated, art?.water);
                AssetDatabase.SaveAssets();
                if (!EditorSceneManager.SaveScene(preview, scenePath)) throw new IOException($"Could not save {scenePath}.");
                saved = true;
                Debug.Log($"GAM3RAVINE: preview={scenePath} pack={pack} cells={meta.cells.Length} view={viewIndex} art={(art == null ? "diagnostic" : "project")}");
            }
            catch (Exception error)
            {
                if (!saved && preview.IsValid()) EditorSceneManager.CloseScene(preview, true);
                if (!saved && generated != null && AssetDatabase.IsValidFolder(generated)) AssetDatabase.DeleteAsset(generated);
                Debug.LogError("GAM3RAVINE: FAILED " + error);
                if (Application.isBatchMode) EditorApplication.Exit(1);
            }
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

        static Art LoadArt(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            Art result = JsonUtility.FromJson<Art>(File.ReadAllText(path));
            if (result?.palette?.Length != Names.Length) throw new InvalidDataException("Art map needs seven palette entries.");
            return result;
        }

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
                    var copy = new Material(Asset<Material>(slot.materials[material])) { enableInstancing = true };
                    AssetDatabase.CreateAsset(copy, $"{folder}/Slot{i}-{material}.mat");
                    materials[material] = copy;
                }
                entries[i] = new RavineWorld.PaletteEntry { Mesh = mesh, Materials = materials, CastShadows = slot.castShadows };
            }
            return entries;
        }

        static T Asset<T>(string path) where T : UnityEngine.Object => AssetDatabase.LoadAssetAtPath<T>(path) ??
            throw new FileNotFoundException($"Missing Unity {typeof(T).Name} asset: {path}");

        static RavineWorld.PaletteEntry[] DiagnosticPalette(string folder)
        {
            var entries = new RavineWorld.PaletteEntry[Names.Length];
            Material bark = SaveMaterial(folder, "Trunk", new Color(.26f, .20f, .13f), true);
            for (int i = 0; i < entries.Length; i++)
            {
                string name = Names[i].Replace(" ", "-");
                Mesh mesh = RavinePreviewGeometry.Create(i, name);
                AssetDatabase.CreateAsset(mesh, $"{folder}/{name}.asset");
                Material material = SaveMaterial(folder, name, Colors[i], true);
                entries[i] = new RavineWorld.PaletteEntry { Mesh = mesh,
                    Materials = mesh.subMeshCount == 2 ? new[] { material, bark } : new[] { material },
                    CastShadows = i == 0 || i == 1 || i == 4 };
            }
            return entries;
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

        static void AddWater(Meta meta, string folder, string materialPath)
        {
            if (float.IsNaN(meta.waterM) || float.IsInfinity(meta.waterM)) return;
            int minX = meta.cells[0].x, maxX = minX, minZ = meta.cells[0].z, maxZ = minZ;
            foreach (Cell cell in meta.cells)
            {
                minX = Math.Min(minX, cell.x); maxX = Math.Max(maxX, cell.x);
                minZ = Math.Min(minZ, cell.z); maxZ = Math.Max(maxZ, cell.z);
            }
            GameObject water = GameObject.CreatePrimitive(PrimitiveType.Plane);
            water.name = "Ravine water level";
            UnityEngine.Object.DestroyImmediate(water.GetComponent<Collider>());
            water.transform.position = new Vector3((minX + maxX + 1) * meta.cellSizeM * .5f, meta.waterM,
                (minZ + maxZ + 1) * meta.cellSizeM * .5f);
            water.transform.localScale = new Vector3((maxX - minX + 1) * meta.cellSizeM / 10f, 1,
                (maxZ - minZ + 1) * meta.cellSizeM / 10f);
            water.GetComponent<Renderer>().sharedMaterial = materialPath == null ?
                SaveMaterial(folder, "Water", new Color(.16f, .33f, .33f), false) : Asset<Material>(materialPath);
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
