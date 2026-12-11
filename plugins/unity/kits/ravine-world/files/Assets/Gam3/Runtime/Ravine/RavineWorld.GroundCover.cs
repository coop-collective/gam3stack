using System;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public TerrainLayer FineGroundCoverLayer;
        public TerrainLayer FineMossCoverLayer;

        private static readonly int GroundCoverTextureId = Shader.PropertyToID("_RavineGroundCover");
        private static readonly int GroundCoverMappingId = Shader.PropertyToID("_RavineGroundCoverMapping");
        private static readonly int GroundCoverWaterId = Shader.PropertyToID("_RavineGroundCoverWater");
        private static readonly int MossCoverTextureId = Shader.PropertyToID("_RavineMossCover");
        private static readonly int MossCoverMappingId = Shader.PropertyToID("_RavineMossCoverMapping");
        private static readonly int FlatTerrainId = Shader.PropertyToID("_RavineFlatTerrain");
        private static readonly int TerrainColorId = Shader.PropertyToID("_RavineTerrainColor");

        private RavineGroundCover groundCover, mossCover;
        private RavineGroundCover finePaintGroundCover, finePaintMossCover;
        private Texture2D groundCoverTexture, mossCoverTexture;
        private TerrainLayer[] paintedFineLayers, paintedFineMossLayers;
        private MaterialPropertyBlock fineCoverProperties, horizonCoverProperties;

        private void ConfigureTerrainCover(string json, string directory)
        {
            groundCover = RavineGroundCover.Load(json, directory);
            mossCover = RavineGroundCover.Load(json, directory, "mossCover");
            if (groundCover == null && mossCover == null) return;
            if (hasGraphics)
            {
                groundCoverTexture = CreateCoverTexture(groundCover, "Ravine ground-cover atlas");
                mossCoverTexture = CreateCoverTexture(mossCover, "Ravine moss atlas");
            }
            BindTerrainCover(FineTerrainMaterial, ref fineCoverProperties);
            if (TerrainLayers.Length == 0) return;

            if (FineGroundCoverLayer != null && !SupportsCover(FineTerrainMaterial, GroundCoverTextureId, GroundCoverMappingId))
                finePaintGroundCover = groundCover;
            if (FineMossCoverLayer != null && !SupportsCover(FineTerrainMaterial, MossCoverTextureId, MossCoverMappingId))
                finePaintMossCover = mossCover;
            if (finePaintGroundCover != null)
                paintedFineLayers = AppendFineLayer(TerrainLayers, FineGroundCoverLayer);
            if (finePaintMossCover != null)
                paintedFineMossLayers = AppendFineLayer(paintedFineLayers ?? TerrainLayers, FineMossCoverLayer);
        }

        private static TerrainLayer[] AppendFineLayer(TerrainLayer[] layers, TerrainLayer layer)
        {
            var result = new TerrainLayer[layers.Length + 1];
            Array.Copy(layers, result, layers.Length);
            result[layers.Length] = layer;
            return result;
        }

        private static Texture2D CreateCoverTexture(RavineGroundCover atlas, string name)
        {
            if (atlas == null) return null;
            var texture = new Texture2D(atlas.Size, atlas.Size, TextureFormat.R8, true, true)
            {
                name = name,
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Trilinear
            };
            try
            {
                texture.SetPixelData(atlas.Pixels, 0);
                texture.Apply(true, true);
                return texture;
            }
            catch
            {
                Destroy(texture);
                throw;
            }
        }

        private void BindTerrainCover(Material material, ref MaterialPropertyBlock properties)
        {
            if (BindCover(material, groundCover, groundCoverTexture, GroundCoverTextureId, GroundCoverMappingId, ref properties) &&
                material.HasProperty(GroundCoverWaterId))
                properties.SetVector(GroundCoverWaterId, RavineWire.Finite(manifest.waterM) ?
                    new Vector4(worldOrigin.y + manifest.waterM, 1, 0, 0) : Vector4.zero);
            BindCover(material, mossCover, mossCoverTexture, MossCoverTextureId, MossCoverMappingId, ref properties);
        }

        private bool BindCover(Material material, RavineGroundCover atlas, Texture2D texture, int textureId,
            int mappingId, ref MaterialPropertyBlock properties)
        {
            if (texture == null || !SupportsCover(material, textureId, mappingId)) return false;
            properties ??= new MaterialPropertyBlock();
            properties.SetTexture(textureId, texture);
            properties.SetVector(mappingId, new Vector4(worldOrigin.x + atlas.OriginX, worldOrigin.z + atlas.OriginZ,
                atlas.InverseExtent, 1));
            return true;
        }

        private static bool SupportsCover(Material material, int textureId, int mappingId) =>
            material != null && material.HasProperty(textureId) && material.HasProperty(mappingId);

        private bool HasTerrainCover(Material material) =>
            (groundCover != null && SupportsCover(material, GroundCoverTextureId, GroundCoverMappingId)) ||
            (mossCover != null && SupportsCover(material, MossCoverTextureId, MossCoverMappingId));

        private void DisableTerrainCover()
        {
            if (groundCoverTexture != null) Destroy(groundCoverTexture);
            if (mossCoverTexture != null) Destroy(mossCoverTexture);
            groundCoverTexture = mossCoverTexture = null;
            groundCover = mossCover = finePaintGroundCover = finePaintMossCover = null;
            paintedFineLayers = paintedFineMossLayers = null;
            fineCoverProperties = horizonCoverProperties = null;
        }
    }
}
