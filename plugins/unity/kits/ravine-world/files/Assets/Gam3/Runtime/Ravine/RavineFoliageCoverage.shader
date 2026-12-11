Shader "Gam3/Ravine Foliage Coverage"
{
    Properties
    {
        _MainTex ("Base color and coverage", 2D) = "white" {}
        _Color ("Base color factor", Color) = (1, 1, 1, 1)
        _Cutoff ("Alpha cutoff", Range(0, 1)) = .5
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull mode", Float) = 0
    }

    SubShader
    {
        Tags { "Queue"="AlphaTest" "RenderType"="TransparentCutout" }
        Cull [_Cull]

        Pass
        {
            Name "FORWARD"
            Tags { "LightMode"="ForwardBase" "PassFlags"="OnlyDirectional" }
            AlphaToMask On

            CGPROGRAM
            #pragma target 3.0
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_fwdbase nolightmap nodirlightmap nodynlightmap novertexlight
            #pragma multi_compile_fog
            #pragma multi_compile_instancing

            #include "UnityCG.cginc"
            #include "Lighting.cginc"
            #include "AutoLight.cginc"

            sampler2D _MainTex;
            float4 _MainTex_ST;
            fixed4 _Color;
            half _Cutoff;

            struct Vertex
            {
                float4 vertex : POSITION;
                float3 normal : NORMAL;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 pos : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 worldPosition : TEXCOORD1;
                half3 worldNormal : TEXCOORD2;
                UNITY_LIGHTING_COORDS(3, 4)
                UNITY_FOG_COORDS(5)
                UNITY_VERTEX_OUTPUT_STEREO
            };

            Varyings vert(Vertex v)
            {
                UNITY_SETUP_INSTANCE_ID(v);
                Varyings output;
                UNITY_INITIALIZE_OUTPUT(Varyings, output);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);
                output.pos = UnityObjectToClipPos(v.vertex);
                output.uv = TRANSFORM_TEX(v.uv, _MainTex);
                output.worldPosition = mul(unity_ObjectToWorld, v.vertex).xyz;
                output.worldNormal = UnityObjectToWorldNormal(v.normal);
                UNITY_TRANSFER_LIGHTING(output, float2(0, 0));
                UNITY_TRANSFER_FOG(output, output.pos);
                return output;
            }

            fixed4 frag(Varyings input, float face : VFACE) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);
                fixed4 color = tex2D(_MainTex, input.uv) * _Color;
                // Use the same cutout threshold as the depth-only shadow pass.
                half width = fwidth(color.a);
                half end = min(1, _Cutoff + width);
                half coverage = end > _Cutoff + .001 ? smoothstep(_Cutoff, end, color.a) : 1;
                clip(color.a - _Cutoff);

                half3 normal = normalize(input.worldNormal) * (face < 0 ? -1 : 1);
                half3 lightDirection = normalize(UnityWorldSpaceLightDir(input.worldPosition));
                UNITY_LIGHT_ATTENUATION(attenuation, input, input.worldPosition);
                half3 ambient = max(0, ShadeSH9(half4(normal, 1)));
                half3 direct = _LightColor0.rgb * (attenuation * max(0, dot(normal, lightDirection)));
                fixed4 lit = fixed4(color.rgb * (ambient + direct), coverage);
                UNITY_APPLY_FOG(input.fogCoord, lit);
                return lit;
            }
            ENDCG
        }

        UsePass "Gam3/Ravine Foliage Card/SHADOWCASTER"
    }
}
