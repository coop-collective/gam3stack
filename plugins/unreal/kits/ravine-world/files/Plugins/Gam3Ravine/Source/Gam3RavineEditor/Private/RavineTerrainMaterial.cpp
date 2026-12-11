#include "RavineTerrainMaterial.h"
#include "Gam3RavineMaterialParameters.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "Engine/Texture2D.h"
#include "MaterialEditingLibrary.h"
#include "Misc/App.h"
#include "Materials/Material.h"
#include "Materials/MaterialExpressionComponentMask.h"
#include "Materials/MaterialExpressionCustom.h"
#include "Materials/MaterialExpressionScalarParameter.h"
#include "Materials/MaterialExpressionTextureCoordinate.h"
#include "Materials/MaterialExpressionTextureObjectParameter.h"
#include "Materials/MaterialExpressionVectorParameter.h"
#include "Materials/MaterialExpressionTextureSample.h"
#include "Materials/MaterialExpressionTransform.h"
#include "UObject/Package.h"
#include <initializer_list>

namespace
{
template<class T> T* Node(UMaterial* M, int32 X, int32 Y)
{
    return CastChecked<T>(UMaterialEditingLibrary::CreateMaterialExpression(M,T::StaticClass(),X,Y));
}

using FInput = TPair<FName, UMaterialExpression*>;
UMaterialExpressionCustom* Formula(UMaterial* M, const TCHAR* Label, const TCHAR* Code,
    ECustomMaterialOutputType Type, std::initializer_list<FInput> Inputs, int32 X, int32 Y)
{
    auto* N = Node<UMaterialExpressionCustom>(M,X,Y);
    N->Description = Label;
    N->Code = Code;
    N->OutputType = Type;
    N->Inputs.Reset();
    for (const FInput& Pair : Inputs)
    {
        auto& Pin = N->Inputs.AddDefaulted_GetRef();
        Pin.InputName = Pair.Key;
        Pin.Input.Connect(0,Pair.Value);
    }
    return N;
}
}

UMaterial* CreateRavineTerrainMaterial(const FString& Destination,const FRavineSurface (&Surfaces)[3])
{
    auto* Package = CreatePackage(*(Destination/TEXT("M_RavineTerrain")));
    auto* M = NewObject<UMaterial>(Package,TEXT("M_RavineTerrain"),RF_Public|RF_Standalone);
    M->bTangentSpaceNormal = false;

    UMaterialExpressionTextureCoordinate* UV[3];
    for (int32 I=0; I<3; ++I)
    {
        UV[I]=Node<UMaterialExpressionTextureCoordinate>(M,-1700,I*220);
        UV[I]->CoordinateIndex=I+1;
    }
    // Keep vertex UVs cell-local so half-precision vertex buffers cannot flatten distant tiles.
    UMaterialExpressionScalarParameter* Origin[2];
    for (int32 I=0; I<2; ++I)
    {
        Origin[I]=Node<UMaterialExpressionScalarParameter>(M,-2000,I*180);
        Origin[I]->ParameterName=I==0 ? TEXT("CellOriginXM") : TEXT("CellOriginYM");
        Origin[I]->bUseCustomPrimitiveData=true;
        Origin[I]->PrimitiveDataIndex=I;
    }
    auto* XY=Formula(M,TEXT("Field XY metres"),TEXT("return P+float2(X,Y);"),CMOT_Float2,
        {{TEXT("P"),UV[0]},{TEXT("X"),Origin[0]},{TEXT("Y"),Origin[1]}},-1450,0);
    UMaterialExpressionScalarParameter* Tiles[3];
    const TCHAR* Names[] = { TEXT("ForestFloorTileM"),TEXT("CliffTileM"),TEXT("RiverbedTileM") };
    for (int32 I=0; I<3; ++I)
    {
        Tiles[I]=Node<UMaterialExpressionScalarParameter>(M,-1700,800+I*200);
        Tiles[I]->ParameterName=Names[I];
        Tiles[I]->DefaultValue=Surfaces[I].TileM;
    }
    auto* Weights = Formula(M,TEXT("Slope, shoreline and cliff axis"),
        TEXT("float c=smoothstep(0.60,1.10,length(Grad)); return float3(c,saturate(HW.y)*(1-c),abs(Grad.y)/max(abs(Grad.x)+abs(Grad.y),0.00001));"),
        CMOT_Float3,{{TEXT("Grad"),UV[2]},{TEXT("HW"),UV[1]}},-1100,-250);

    // Cliff walls project on vertical planes. Coordinates span signed cell boundaries.
    const TCHAR* Project[] = { TEXT("return XY/max(Tile,0.001);"),TEXT("return float2(XY.y,HW.x)/max(Tile,0.001);"),
        TEXT("return float2(XY.x,HW.x)/max(Tile,0.001);"),TEXT("return XY/max(Tile,0.001);") };
    const int32 SurfaceOf[]={0,1,1,2};
    UMaterialExpressionTextureSample* Samples[3][4];
    for (int32 P=0; P<4; ++P)
    {
        int32 S=SurfaceOf[P];
        auto* Coord=Formula(M,Names[S],Project[P],CMOT_Float2,
            {{TEXT("XY"),XY},{TEXT("HW"),UV[1]},{TEXT("Tile"),Tiles[S]}},-1150,P*650);
        for (int32 K=0; K<3; ++K)
        {
            auto* T=Node<UMaterialExpressionTextureSample>(M,-850,P*650+K*210);
            T->Texture=Surfaces[S].Maps[K];
            T->SamplerType=K==0 ? SAMPLERTYPE_Color : K==1 ? SAMPLERTYPE_Normal : SAMPLERTYPE_Masks;
            T->SamplerSource=SSM_Wrap_WorldGroupSettings;
            T->Coordinates.Connect(0,Coord);
            Samples[K][P]=T;
        }
    }
    UMaterialExpressionCustom* Blend[3];
    for (int32 K=0; K<3; ++K)
    {
        const TCHAR* Code=K!=1 ? TEXT("return lerp(lerp(F,lerp(A,B,W.z),W.x),R,W.y);") :
            // Convert the sampled tangent perturbation to slope on each projection and
            // remove its normal component before adding it to the unperturbed surface.
            TEXT("float3 n=normalize(float3(-Grad,1)); float2 f=F.xy/max(F.z,0.1),r=R.xy/max(R.z,0.1),a=A.xy/max(A.z,0.1),b=B.xy/max(B.z,0.1); ")
            TEXT("float3 p=lerp(lerp(float3(f,0),lerp(float3(0,a),float3(b.x,0,b.y),W.z),W.x),float3(r,0),W.y); return normalize(n+p-dot(p,n)*n);");
        Blend[K]=Formula(M,K==0 ? TEXT("Surface color") : K==1 ? TEXT("Local surface normal") : TEXT("Occlusion, roughness, metallic"),
            Code,CMOT_Float3,{{TEXT("F"),Samples[K][0]},{TEXT("A"),Samples[K][1]},{TEXT("B"),Samples[K][2]},
                {TEXT("R"),Samples[K][3]},{TEXT("W"),Weights},{TEXT("Grad"),UV[2]}},-450,K*450);
    }
    auto AtlasParameters=[&](const TCHAR* TextureName,const TCHAR* MappingName,int32 Y)
    {
        auto* Texture=Node<UMaterialExpressionTextureObjectParameter>(M,-850,Y);
        Texture->ParameterName=TextureName;
        Texture->Texture=Surfaces[0].Maps[2]; // Linear fallback. A zero inverse width disables the layer.
        Texture->SamplerType=SAMPLERTYPE_Masks;
        auto* Map=Node<UMaterialExpressionVectorParameter>(M,-850,Y+190);
        Map->ParameterName=MappingName;
        Map->DefaultValue=FLinearColor::Transparent;
        return TPair<UMaterialExpressionTextureObjectParameter*,UMaterialExpressionVectorParameter*>{Texture,Map};
    };
    const auto [Cover,Mapping]=AtlasParameters(Gam3RavineMaterial::CoverTexture,Gam3RavineMaterial::CoverMapping,-800);
    auto* Turf=Formula(M,TEXT("Ground-cover atlas"),TEXT(R"(
        [branch] if (Map.z <= 0.0) return Base;
        float2 uv = saturate((XY-Map.xy)*Map.z);
        float weight = Texture2DSample(Cover,CoverSampler,uv).r * 0.80
                     * smoothstep(0.30,0.68,rsqrt(1.0+dot(Grad,Grad)))
                     * smoothstep(0.04,0.85,HW.x-Map.w);
        float2 p=XY*2.2+HW.x*float2(0.6,1.2), cell=floor(p), f=frac(p);
        f=f*f*(3.0-2.0*f);
        float h[4];
        [unroll] for (int i=0;i<4;++i) {
            float2 q=cell+float2(i&1,i>>1);
            float3 v=frac(q.xyx*float3(0.1031,0.1030,0.0973));
            v+=dot(v,v.yzx+33.33);
            h[i]=frac((v.x+v.y)*v.z);
        }
        float grain=lerp(lerp(h[0],h[1],f.x),lerp(h[2],h[3],f.x),f.y);
        float3 leaf=lerp(float3(0.052,0.105,0.027),float3(0.13,0.20,0.067),grain);
        leaf*=clamp(dot(Base,float3(0.2126,0.7152,0.0722))/0.19,0.53,1.5);
        return lerp(Base,leaf,weight);
    )"),CMOT_Float3,{{TEXT("Base"),Blend[0]},{TEXT("XY"),XY},{TEXT("HW"),UV[1]},
                    {TEXT("Grad"),UV[2]},{TEXT("Cover"),Cover},{TEXT("Map"),Mapping}},-180,-220);
    // Output 5 carries RGBA: pack-space origin, inverse width and water elevation.
    Turf->Inputs.Last().Input.Connect(5,Mapping);
    const auto [MossAtlas,MossMap]=AtlasParameters(Gam3RavineMaterial::MossTexture,Gam3RavineMaterial::MossMapping,-1270);
    auto* Moss=Formula(M,TEXT("Moss-cover atlas"),TEXT(R"(
        [branch] if (Map.z <= 0.0) return Base;
        float2 uv=saturate((XY-Map.xy)*Map.z);
        float slope=1.0-rsqrt(1.0+dot(Grad,Grad));
        float weight=0.85*Texture2DSample(Cover,CoverSampler,uv).r*smoothstep(0.35,0.72,slope);
        return lerp(Base,Base*float3(0.39,0.60,0.26)+float3(0.018,0.035,0.008),weight);
    )"),CMOT_Float3,{{TEXT("Base"),Turf},{TEXT("XY"),XY},{TEXT("Grad"),UV[2]},
                    {TEXT("Cover"),MossAtlas},{TEXT("Map"),MossMap}},70,-220);
    if (!UMaterialEditingLibrary::ConnectMaterialProperty(Moss,TEXT(""),MP_BaseColor)) return nullptr;
    auto* WorldNormal=Node<UMaterialExpressionTransform>(M,-200,350);
    WorldNormal->TransformSourceType=TRANSFORMSOURCE_Local;
    WorldNormal->TransformType=TRANSFORM_World;
    WorldNormal->Input.Connect(0,Blend[1]);
    if (!UMaterialEditingLibrary::ConnectMaterialProperty(WorldNormal,TEXT(""),MP_Normal)) return nullptr;
    const EMaterialProperty Properties[]={MP_AmbientOcclusion,MP_Roughness,MP_Metallic};
    for (int32 K=0; K<3; ++K)
    {
        auto* Mask=Node<UMaterialExpressionComponentMask>(M,-180,700+K*130);
        Mask->R=K==0; Mask->G=K==1; Mask->B=K==2; Mask->A=false;
        Mask->Input.Connect(0,Blend[2]);
        if (!UMaterialEditingLibrary::ConnectMaterialProperty(Mask,TEXT(""),Properties[K])) return nullptr;
    }
    if (FApp::CanEverRender())
    {
        const auto Errors=UMaterialEditingLibrary::RecompileMaterial(M);
        for (const FString& Error:Errors) UE_LOG(LogTemp,Error,TEXT("Ravine material: %s"),*Error);
        if (!Errors.IsEmpty()) return nullptr;
    }
    else
    {
        M->PostEditChange();
        UE_LOG(LogTemp,Display,TEXT("Ravine material graph created. Shader compilation requires a renderer or target cook."));
    }
    FAssetRegistryModule::AssetCreated(M);
    M->MarkPackageDirty();
    return M;
}
