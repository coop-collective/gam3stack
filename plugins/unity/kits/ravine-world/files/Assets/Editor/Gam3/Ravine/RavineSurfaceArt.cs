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
