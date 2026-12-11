Shader "Gam3/Ravine Foliage Card"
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
        CGPROGRAM
        #pragma surface surf Lambert alphatest:_Cutoff addshadow
        #pragma target 3.0

        sampler2D _MainTex;
        fixed4 _Color;

        struct Input
        {
            float2 uv_MainTex;
            float face : VFACE;
        };

        void surf(Input input, inout SurfaceOutput output)
        {
            fixed4 color = tex2D(_MainTex, input.uv_MainTex) * _Color;
            output.Albedo = color.rgb;
            output.Alpha = color.a;
            output.Normal = fixed3(0, 0, input.face < 0 ? -1 : 1);
        }
        ENDCG
    }
}
