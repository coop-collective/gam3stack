using System;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace Gam3.Ravine
{
    internal static class RavineFbxArt
    {
        [Serializable] internal sealed class Source
        {
            public string name = null, baseColor = null;
            public float[] baseColorFactor = null;
            public bool cutout = false, doubleSided = false;
            public float cutoff = .5f;
        }

        [Serializable] internal sealed class MaterialSet
        {
            public Source[] materials = null;
        }

        internal static Material Import(Source source, string palettePath, string folder, string assetName, bool msaaCoverage)
        {
            if (GraphicsSettings.currentRenderPipeline != null)
                throw new InvalidOperationException("The stock ravine FBX materials use the Built-in Render Pipeline. Use your project's GLB importer or Unity material mapping for this SRP.");
            if (source.baseColorFactor?.Length != 4 || !(source.cutoff >= 0 && source.cutoff <= 1))
                throw new InvalidDataException($"Invalid converted ravine FBX material {assetName}.");
            string shaderName = source.cutout && msaaCoverage ? "Gam3/Ravine Foliage Coverage" : "Gam3/Ravine Foliage Card";
            Shader shader = Shader.Find(shaderName);
            if (shader == null) throw new InvalidOperationException($"The stock ravine FBX shader is missing: {shaderName}.");

            float[] rgba = source.baseColorFactor;
            var tint = new Color(rgba[0], rgba[1], rgba[2], rgba[3]);
            var texture = source.baseColor == null ? null : ImportTexture(source, palettePath, tint.a);
            var material = new Material(shader)
            {
                mainTexture = texture,
                color = tint,
                enableInstancing = true,
                renderQueue = (int)(source.cutout ? RenderQueue.AlphaTest : RenderQueue.Geometry)
            };
            material.SetFloat("_Cutoff", source.cutout ? source.cutoff : -1);
            material.SetFloat("_Cull", (float)(source.doubleSided ? CullMode.Off : CullMode.Back));
            if (!source.cutout) material.SetOverrideTag("RenderType", "Opaque");
            AssetDatabase.CreateAsset(material, $"{folder}/{assetName}.mat");
            return material;
        }

        private static Texture2D ImportTexture(Source source, string palettePath, float factorAlpha)
        {
            string path = RavinePreview.UnityAssetPath(RavineSurfaceArt.ResolvePath(palettePath, source.baseColor));
            if (!(AssetImporter.GetAtPath(path) is TextureImporter importer))
                throw new InvalidDataException($"Unity could not import the converted FBX color texture: {path}");
            if (source.cutout)
            {
                float reference = Mathf.Clamp01(source.cutoff / Mathf.Max(.0001f, factorAlpha));
                if (importer.alphaSource != TextureImporterAlphaSource.FromInput || !importer.alphaIsTransparency ||
                    !importer.mipmapEnabled || !importer.mipMapsPreserveCoverage ||
                    !Mathf.Approximately(importer.alphaTestReferenceValue, reference))
                {
                    importer.alphaSource = TextureImporterAlphaSource.FromInput;
                    importer.alphaIsTransparency = true;
                    importer.mipmapEnabled = true;
                    importer.mipMapsPreserveCoverage = true;
                    importer.alphaTestReferenceValue = reference;
                    importer.SaveAndReimport();
                }
            }
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path)
                ?? throw new InvalidDataException($"No Unity texture was created for {path}.");
        }
    }
}
