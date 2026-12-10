Shader "Gam3/Ravine Coarse Terrain"
{
    Properties
    {
        [NoScaleOffset] _RavineControl ("Ravine layer weights", 2D) = "white" {}
        _ForestColor ("Forest floor", 2D) = "white" {}
        _CliffColor ("Cliff", 2D) = "white" {}
        _RiverColor ("Riverbed", 2D) = "white" {}
        [HideInInspector] [NoScaleOffset] _RavineGroundCover ("Ground-cover atlas", 2D) = "black" {}
        [HideInInspector] _RavineGroundCoverMapping ("Ground-cover mapping", Vector) = (0, 0, 0, 0)
        [HideInInspector] _RavineGroundCoverWater ("Ground-cover water level", Vector) = (0, 0, 0, 0)
        [HideInInspector] [NoScaleOffset] _RavineMossCover ("Moss atlas", 2D) = "black" {}
        [HideInInspector] _RavineMossCoverMapping ("Moss mapping", Vector) = (0, 0, 0, 0)
        [HideInInspector] _RavineFlatTerrain ("Flat terrain base", Float) = 0
        [HideInInspector] _RavineTerrainColor ("Flat terrain color", Color) = (.27, .33, .21, 1)
    }

    SubShader
    {
        Tags { "RenderType"="Opaque" }
        CGPROGRAM
        #pragma surface surf Standard vertex:terrainVert fullforwardshadows
        #pragma target 3.0

        sampler2D _RavineControl, _ForestColor, _CliffColor, _RiverColor;
        sampler2D _RavineGroundCover, _RavineMossCover;
        float4 _ForestColor_ST, _CliffColor_ST, _RiverColor_ST, _RavineControl_TexelSize;
        float4 _RavineGroundCoverMapping, _RavineGroundCoverWater, _RavineMossCoverMapping;
        half _RavineFlatTerrain;
        half4 _RavineTerrainColor;

        struct Input
        {
            float2 tileUV;
            float3 worldPos;
            float3 worldNormal;
        };

        void terrainVert(inout appdata_full vertex, out Input result)
        {
            UNITY_INITIALIZE_OUTPUT(Input, result);
            result.tileUV = vertex.texcoord.xy;
        }

        void surf(Input input, inout SurfaceOutputStandard output)
        {
            half3 albedo = _RavineTerrainColor.rgb;
            if (_RavineFlatTerrain < .5)
            {
                float2 halfTexel = _RavineControl_TexelSize.xy * .5;
                float2 controlUV = lerp(halfTexel, 1 - halfTexel, input.tileUV);
                half3 weights = tex2D(_RavineControl, controlUV).rgb;
                weights /= max(dot(weights, half3(1, 1, 1)), .001);
                half3 forest = tex2D(_ForestColor, TRANSFORM_TEX(input.tileUV, _ForestColor)).rgb;
                half3 cliff = tex2D(_CliffColor, TRANSFORM_TEX(input.tileUV, _CliffColor)).rgb;
                half3 river = tex2D(_RiverColor, TRANSFORM_TEX(input.tileUV, _RiverColor)).rgb;
                albedo = forest * weights.r + cliff * weights.g + river * weights.b;
            }
            if (_RavineGroundCoverMapping.w > 0)
            {
                float2 atlasM = input.worldPos.xz - _RavineGroundCoverMapping.xy;
                float2 atlasUV = saturate(atlasM * _RavineGroundCoverMapping.z);
                half cover = tex2D(_RavineGroundCover, atlasUV).r;
                half slope = smoothstep(.30, .68, normalize(input.worldNormal).y);
                half dry = _RavineGroundCoverWater.y > 0 ?
                    smoothstep(.04, .85, input.worldPos.y - _RavineGroundCoverWater.x) : 1;
                half blend = .80 * cover * slope * dry;
                if (blend > 0)
                {
                    #ifdef UNITY_COLORSPACE_GAMMA
                        albedo = GammaToLinearSpace(albedo);
                    #endif
                    half grain = .5 + .3 * sin(dot(atlasM, float2(2.31, .82))) * sin(dot(atlasM, float2(-.71, 3.47)));
                    half3 leaf = lerp(half3(.052, .105, .027), half3(.13, .20, .067), grain);
                    leaf *= clamp(dot(albedo, half3(.2126, .7152, .0722)) / .19, .53, 1.5);
                    albedo = lerp(albedo, leaf, blend);
                    #ifdef UNITY_COLORSPACE_GAMMA
                        albedo = LinearToGammaSpace(albedo);
                    #endif
                }
            }
            if (_RavineMossCoverMapping.w > 0)
            {
                float2 mossUV = saturate((input.worldPos.xz - _RavineMossCoverMapping.xy) * _RavineMossCoverMapping.z);
                half moss = tex2D(_RavineMossCover, mossUV).r;
                float slope = 1.0f - normalize(input.worldNormal).y;
                half blend = .85f * moss * smoothstep(.35f, .72f, slope);
                if (blend > 0)
                {
                    #ifdef UNITY_COLORSPACE_GAMMA
                        albedo = GammaToLinearSpace(albedo);
                    #endif
                    half3 mossColor = albedo * half3(.39, .60, .26) + half3(.018, .035, .008);
                    albedo = lerp(albedo, mossColor, blend);
                    #ifdef UNITY_COLORSPACE_GAMMA
                        albedo = LinearToGammaSpace(albedo);
                    #endif
                }
            }
            output.Albedo = albedo;
            output.Smoothness = _RavineFlatTerrain > .5 ? .12 : .22;
            output.Alpha = 1;
        }
        ENDCG
    }

    FallBack "Diffuse"
}
