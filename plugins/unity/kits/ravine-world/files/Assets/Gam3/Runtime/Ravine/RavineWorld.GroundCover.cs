using System;
using UnityEngine;

namespace Gam3.Ravine
{
    public sealed partial class RavineWorld
    {
        public TerrainLayer FineGroundCoverLayer;

        private static readonly int GroundCoverTextureId = Shader.PropertyToID("_RavineGroundCover");
        private static readonly int GroundCoverMappingId = Shader.PropertyToID("_RavineGroundCoverMapping");
        private static readonly int GroundCoverWaterId = Shader.PropertyToID("_RavineGroundCoverWater");
        private static readonly int FlatTerrainId = Shader.PropertyToID("_RavineFlatTerrain");
        private static readonly int TerrainColorId = Shader.PropertyToID("_RavineTerrainColor");

        private RavineGroundCover groundCover;
        private Texture2D groundCoverTexture;
        private TerrainLayer[] paintedFineLayers;
        private MaterialPropertyBlock fineGroundCoverProperties, horizonGroundCoverProperties;

        private void ConfigureGroundCover(string json, string directory)
        {
            groundCover = RavineGroundCover.Load(json, directory);
            if (groundCover == null) return;
            if (hasGraphics)
            {
                groundCoverTexture = new Texture2D(groundCover.Size, groundCover.Size, TextureFormat.R8, true, true)
                {
                    name = "Ravine ground-cover atlas",
                    wrapMode = TextureWrapMode.Clamp,
                    filterMode = FilterMode.Trilinear
                };
                groundCoverTexture.SetPixelData(groundCover.Pixels, 0);
                groundCoverTexture.Apply(true, true);
            }
            BindGroundCover(FineTerrainMaterial, ref fineGroundCoverProperties);
            if (FineGroundCoverLayer != null && TerrainLayers.Length > 0 && !SupportsGroundCover(FineTerrainMaterial))
            {
                paintedFineLayers = new TerrainLayer[TerrainLayers.Length + 1];
                Array.Copy(TerrainLayers, paintedFineLayers, TerrainLayers.Length);
                paintedFineLayers[TerrainLayers.Length] = FineGroundCoverLayer;
            }
        }

        private void BindGroundCover(Material material, ref MaterialPropertyBlock properties)
        {
            if (groundCoverTexture == null || !SupportsGroundCover(material)) return;
            properties ??= new MaterialPropertyBlock();
            properties.SetTexture(GroundCoverTextureId, groundCoverTexture);
            properties.SetVector(GroundCoverMappingId, new Vector4(worldOrigin.x + groundCover.OriginX,
                worldOrigin.z + groundCover.OriginZ, groundCover.InverseExtent, 1));
            if (material.HasProperty(GroundCoverWaterId))
                properties.SetVector(GroundCoverWaterId, RavineWire.Finite(manifest.waterM) ?
                    new Vector4(worldOrigin.y + manifest.waterM, 1, 0, 0) : Vector4.zero);
        }

        private static bool SupportsGroundCover(Material material) => material != null &&
            material.HasProperty(GroundCoverTextureId) && material.HasProperty(GroundCoverMappingId);

        private void DisableGroundCover()
        {
            if (groundCoverTexture != null) Destroy(groundCoverTexture);
            groundCoverTexture = null;
            groundCover = null;
            paintedFineLayers = null;
            fineGroundCoverProperties = horizonGroundCoverProperties = null;
        }
    }
}
