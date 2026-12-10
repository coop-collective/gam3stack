Shader "Gam3/Ravine Coarse Terrain"
{
    Properties
    {
        [NoScaleOffset] _RavineControl ("Ravine layer weights", 2D) = "white" {}
        _ForestColor ("Forest floor", 2D) = "white" {}
        _CliffColor ("Cliff", 2D) = "white" {}
        _RiverColor ("Riverbed", 2D) = "white" {}
    }

    SubShader
    {
        Tags { "RenderType"="Opaque" }
        CGPROGRAM
        #pragma surface surf Standard vertex:terrainVert fullforwardshadows
        #pragma target 3.0

        sampler2D _RavineControl, _ForestColor, _CliffColor, _RiverColor;
        float4 _ForestColor_ST, _CliffColor_ST, _RiverColor_ST, _RavineControl_TexelSize;

        struct Input
        {
            float2 tileUV;
        };

        void terrainVert(inout appdata_full vertex, out Input result)
        {
            UNITY_INITIALIZE_OUTPUT(Input, result);
            result.tileUV = vertex.texcoord.xy;
        }

        void surf(Input input, inout SurfaceOutputStandard output)
        {
            float2 halfTexel = _RavineControl_TexelSize.xy * .5;
            float2 controlUV = lerp(halfTexel, 1 - halfTexel, input.tileUV);
            half3 weights = tex2D(_RavineControl, controlUV).rgb;
            weights /= max(dot(weights, half3(1, 1, 1)), .001);
            half3 forest = tex2D(_ForestColor, TRANSFORM_TEX(input.tileUV, _ForestColor)).rgb;
            half3 cliff = tex2D(_CliffColor, TRANSFORM_TEX(input.tileUV, _CliffColor)).rgb;
            half3 river = tex2D(_RiverColor, TRANSFORM_TEX(input.tileUV, _RiverColor)).rgb;
            output.Albedo = forest * weights.r + cliff * weights.g + river * weights.b;
            output.Smoothness = .22;
            output.Alpha = 1;
        }
        ENDCG
    }

    FallBack "Diffuse"
}
