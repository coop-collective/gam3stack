using System;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    internal static class RavineSurfaceArt
    {
        [Serializable] internal sealed class Palette
        {
            public Source forestFloor = null, cliff = null, riverbed = null;
        }

        [Serializable] internal sealed class Source
        {
            public string color = null, normal = null, orm = null;
            public float tileM = 0;
        }

        private static readonly string[] Names = { "ForestFloor", "Cliff", "Riverbed" };
        private static readonly string[] ProxyTextures = { "_ForestColor", "_CliffColor", "_RiverColor" };
        private static readonly float[] DefaultTiles = { 4, 8, 4 };

        internal static TerrainLayer[] Import(Palette palette, string path, string folder, float cellSize)
        {
            if (float.IsNaN(cellSize) || float.IsInfinity(cellSize) || cellSize <= 0)
                throw new InvalidDataException("The ravine pack must specify a positive cell size before importing textures.");
            var sources = new[] { palette.forestFloor, palette.cliff, palette.riverbed };
            var layers = new TerrainLayer[sources.Length];
            bool hdrp = GraphicsSettings.defaultRenderPipeline?.GetType().Name == "HDRenderPipelineAsset";
            for (int i = 0; i < sources.Length; i++)
            {
                Source source = sources[i];
                string name = Names[i];
                if (string.IsNullOrWhiteSpace(source?.color))
                    throw new InvalidDataException($"Ravine surface {name} needs a diffuse color texture.");
                if (float.IsNaN(source.tileM) || float.IsInfinity(source.tileM) || source.tileM < 0)
                    throw new InvalidDataException($"Ravine surface {name} has an invalid tileM.");
                float requested = source.tileM > 0 ? source.tileM : DefaultTiles[i];
                // Use whole repeats within each tile so Unity Terrain's local UVs preserve phase at cell seams.
                float period = cellSize / Mathf.Max(1, Mathf.Round(cellSize / requested));
                if (float.IsNaN(period) || float.IsInfinity(period) || period <= 0)
                    throw new InvalidDataException($"Ravine surface {name} repeat period is too small for this pack.");
                layers[i] = new TerrainLayer
                {
                    diffuseTexture = ImportImage(path, source.color, folder, name + "-color", TextureImporterType.Default, true),
                    normalMapTexture = source.normal == null ? null : ImportImage(path, source.normal, folder, name + "-normal",
                        TextureImporterType.NormalMap, false),
                    maskMapTexture = source.orm == null ? null : ImportMask(path, source.orm, folder, name, hdrp),
                    tileSize = new Vector2(period, period),
                    normalScale = 1,
                    smoothness = .2f
                };
                AssetDatabase.CreateAsset(layers[i], $"{folder}/{name}.terrainlayer");
            }
            return layers;
        }

        internal static bool CanBindCoarse(Material material)
        {
            if (!material.HasProperty("_RavineControl")) return false;
            foreach (string property in ProxyTextures)
                if (!material.HasProperty(property)) return false;
            return true;
        }

        internal static Material CreateCoarse(TerrainLayer[] layers, float cellSize, string folder, Material source = null)
        {
            Shader shader = source != null ? source.shader : Shader.Find("Gam3/Ravine Coarse Terrain");
            if (shader == null) throw new InvalidOperationException("Ravine layered coarse terrain shader is missing.");
            var material = source != null ? new Material(source) : new Material(shader);
            for (int i = 0; i < layers.Length; i++)
            {
                TerrainLayer layer = layers[i];
                string property = ProxyTextures[i];
                material.SetTexture(property, layer.diffuseTexture);
                material.SetTextureScale(property, new Vector2(cellSize / layer.tileSize.x, cellSize / layer.tileSize.y));
                material.SetTextureOffset(property, new Vector2(layer.tileOffset.x / layer.tileSize.x, layer.tileOffset.y / layer.tileSize.y));
            }
            AssetDatabase.CreateAsset(material, $"{folder}/CoarseTerrain.mat");
            return material;
        }

        internal static Material CreateFlatCover(string name, Color color, string folder)
        {
            Shader shader = Shader.Find("Gam3/Ravine Coarse Terrain");
            if (shader == null) throw new InvalidOperationException("Ravine layered coarse terrain shader is missing.");
            var material = new Material(shader);
            material.SetFloat("_RavineFlatTerrain", 1);
            material.SetColor("_RavineTerrainColor", color);
            AssetDatabase.CreateAsset(material, $"{folder}/{name}.mat");
            return material;
        }

        internal static TerrainLayer CreateGroundCoverLayer(TerrainLayer soil, string folder) =>
            CreateTintedLayer(soil, folder, "GroundCover", source =>
            {
                float luma = .2126f * source.r + .7152f * source.g + .0722f * source.b;
                var dark = new Color(.052f, .105f, .027f);
                var bright = new Color(.13f, .20f, .067f);
                return Color.Lerp(dark, bright, Mathf.InverseLerp(.04f, .36f, luma)) * Mathf.Clamp(luma / .19f, .53f, 1.5f);
            });

        internal static TerrainLayer CreateMossCoverLayer(TerrainLayer cliff, string folder) =>
            CreateTintedLayer(cliff, folder, "MossCover",
                source => new Color(source.r * .39f + .018f, source.g * .60f + .035f, source.b * .26f + .008f));

        private static TerrainLayer CreateTintedLayer(TerrainLayer sourceLayer, string folder, string name, Func<Color, Color> tint)
        {
            Texture2D source = sourceLayer?.diffuseTexture;
            if (source == null) return null;
            Texture2D readable = source, decoded = null;
            try
            {
                string path = AssetDatabase.GetAssetPath(source);
                bool sourceIsSrgb = source.isDataSRGB;
                bool useAlpha = string.IsNullOrEmpty(path) || !(AssetImporter.GetAtPath(path) is TextureImporter importer) ||
                    importer.alphaSource != TextureImporterAlphaSource.None;
                if (!source.isReadable)
                {
                    string extension = Path.GetExtension(path).ToLowerInvariant();
                    if ((extension != ".png" && extension != ".jpg" && extension != ".jpeg") || !File.Exists(path)) return null;
                    decoded = new Texture2D(2, 2, TextureFormat.RGBA32, false, !sourceIsSrgb);
                    if (!decoded.LoadImage(File.ReadAllBytes(path))) return null;
                    readable = decoded;
                }

                int width = Mathf.Min(256, readable.width), height = Mathf.Min(256, readable.height);
                var tinted = new Color32[width * height];
                Color32[] pixels = readable.GetPixels32();
                for (int z = 0; z < height; z++)
                {
                    int row = ((2 * z + 1) * readable.height / (2 * height)) * readable.width;
                    for (int x = 0; x < width; x++)
                    {
                        Color32 raw = pixels[row + (2 * x + 1) * readable.width / (2 * width)];
                        Color encoded = raw;
                        Color sourceColor = sourceIsSrgb ? encoded.linear : encoded;
                        Color32 result = tint(sourceColor).gamma;
                        result.a = useAlpha ? raw.a : (byte)255;
                        tinted[z * width + x] = result;
                    }
                }
                var variant = new Texture2D(width, height, TextureFormat.RGBA32, true, false)
                {
                    name = $"Ravine {name} diffuse",
                    filterMode = source.filterMode,
                    anisoLevel = source.anisoLevel,
                    wrapMode = source.wrapMode
                };
                variant.SetPixels32(tinted);
                variant.Apply(true, true);
                AssetDatabase.CreateAsset(variant, $"{folder}/{name}-color.asset");
                TerrainLayer layer = UnityEngine.Object.Instantiate(sourceLayer);
                layer.diffuseTexture = variant;
                AssetDatabase.CreateAsset(layer, $"{folder}/{name}.terrainlayer");
                return layer;
            }
            finally
            {
                if (decoded != null) UnityEngine.Object.DestroyImmediate(decoded);
            }
        }

        private static Texture2D ImportImage(string palettePath, string value, string folder, string name,
            TextureImporterType type, bool srgb, bool raw = false)
        {
            string source = ResolvePath(palettePath, value);
            string destination = $"{folder}/{name}{Path.GetExtension(source).ToLowerInvariant()}";
            File.Copy(source, destination);
            AssetDatabase.ImportAsset(destination, ImportAssetOptions.ForceSynchronousImport);
            if (!(AssetImporter.GetAtPath(destination) is TextureImporter importer))
                throw new InvalidDataException($"Unity could not import ravine texture {source}.");
            importer.textureType = type;
            importer.sRGBTexture = srgb;
            importer.alphaSource = TextureImporterAlphaSource.None;
            importer.wrapMode = TextureWrapMode.Repeat;
            importer.mipmapEnabled = !raw;
            importer.isReadable = raw;
            if (raw) importer.textureCompression = TextureImporterCompression.Uncompressed;
            importer.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Texture2D>(destination)
                ?? throw new InvalidDataException($"No Unity texture was created for {source}.");
        }

        private static Texture2D ImportMask(string palettePath, string source, string folder, string name, bool hdrp)
        {
            Texture2D orm = ImportImage(palettePath, source, folder, name + "-orm-import", TextureImporterType.Default, false, true);
            Color32[] pixels = orm.GetPixels32();
            for (int i = 0; i < pixels.Length; i++)
            {
                Color32 pixel = pixels[i];
                byte smoothness = (byte)(255 - pixel.g);
                pixels[i] = hdrp ? new Color32(128, smoothness, pixel.b, pixel.r) :
                    new Color32(pixel.b, pixel.r, 128, smoothness);
            }
            var result = new Texture2D(orm.width, orm.height, TextureFormat.RGBA32, true, true)
            {
                name = name + " mask",
                wrapMode = TextureWrapMode.Repeat,
                filterMode = FilterMode.Trilinear
            };
            result.SetPixels32(pixels);
            result.Apply(true, true);
            AssetDatabase.DeleteAsset(AssetDatabase.GetAssetPath(orm));
            AssetDatabase.CreateAsset(result, $"{folder}/{name}-mask.asset");
            return result;
        }

        internal static string ResolvePath(string palettePath, string value)
        {
            if (string.IsNullOrWhiteSpace(value) || Path.IsPathRooted(value))
                throw new InvalidDataException("Ravine palette inputs must use paths relative to the palette or under Assets.");
            bool projectAsset = value.StartsWith("Assets/", StringComparison.Ordinal);
            string directory = projectAsset ? Path.GetFullPath("Assets") : Path.GetDirectoryName(Path.GetFullPath(palettePath));
            string result = projectAsset ? Path.GetFullPath(value) : Path.GetFullPath(Path.Combine(directory, value));
            string prefix = directory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!result.StartsWith(prefix, StringComparison.Ordinal))
                throw new InvalidDataException($"Ravine palette path escapes its folder: {value}");
            return result;
        }
    }
}
