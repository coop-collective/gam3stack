#include "RavineRoute.h"

#include "Gam3RavineWorld.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Dom/JsonObject.h"
#include "DynamicRHI.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

THIRD_PARTY_INCLUDES_START
#include <openssl/sha.h>
THIRD_PARTY_INCLUDES_END

namespace
{
bool ReadPoint(const FJsonObject& Json, const TCHAR* Key, FVector& Out)
{
    const TArray<TSharedPtr<FJsonValue>>* Numbers = nullptr;
    if (!Json.TryGetArrayField(Key, Numbers) || Numbers->Num() != 3) return false;
    double P[3];
    for (int32 I=0; I<3; ++I)
        if (!(*Numbers)[I].IsValid() || (*Numbers)[I]->Type != EJson::Number ||
            !(*Numbers)[I]->TryGetNumber(P[I]) || !FMath::IsFinite(P[I])) return false;
    Out = FVector(P[0], P[2], P[1]) * 100.;
    return !Out.ContainsNaN();
}

bool ReadHash(const FJsonObject& Json, const TCHAR* Key, FString& Hash)
{
    if (!Json.TryGetStringField(Key, Hash) || Hash.Len() != 64) return false;
    for (TCHAR C : Hash) if (!FChar::IsHexDigit(C)) return false;
    Hash.ToLowerInline();
    return true;
}

void ExitIfRequested(uint8 Code)
{
    if (FParse::Param(FCommandLine::Get(), TEXT("Gam3RavineRouteExit")))
        FPlatformMisc::RequestExitWithStatus(false, Code, TEXT("Gam3 ravine acceptance route"));
}
}

bool FRavineRoute::Load(const FString& Path, const FString& Manifest)
{
    FString Text, Format;
    TSharedPtr<FJsonObject> Root;
    if (!FFileHelper::LoadFileToString(Text, *Path) ||
        !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Root) || !Root.IsValid() ||
        !Root->TryGetStringField(TEXT("format"), Format) || Format != TEXT("gam3-ravine-route-v1") ||
        !ReadHash(*Root, TEXT("packSha256"), PackHash) ||
        (Root->HasField(TEXT("manifestSha256")) && !ReadHash(*Root, TEXT("manifestSha256"), ManifestHash)))
        return false;

    ManifestPath = FPaths::ConvertRelativePathToFull(Manifest);
    TArray<uint8> Bytes;
    uint8 Digest[SHA256_DIGEST_LENGTH];
    if (!FFileHelper::LoadFileToArray(Bytes, *Manifest) || !SHA256(Bytes.GetData(), Bytes.Num(), Digest) ||
        (!ManifestHash.IsEmpty() && !BytesToHex(Digest, SHA256_DIGEST_LENGTH).Equals(ManifestHash, ESearchCase::IgnoreCase)))
    {
        UE_LOG(LogTemp, Error, TEXT("Ravine route manifest digest mismatch or unreadable: %s"), *ManifestPath);
        return false;
    }
    ManifestHash = BytesToHex(Digest, SHA256_DIGEST_LENGTH).ToLower();
    if (Root->HasField(TEXT("sampleFrames")))
    {
        double Count;
        if (!Root->HasTypedField<EJson::Number>(TEXT("sampleFrames")) || !Root->TryGetNumberField(TEXT("sampleFrames"),Count) ||
            Count < 1 || Count > 120 || Count != FMath::FloorToDouble(Count)) return false;
        SampleFrames = static_cast<int32>(Count);
    }
    const TArray<TSharedPtr<FJsonValue>>* Items = nullptr;
    if (!Root->TryGetArrayField(TEXT("stops"), Items) || Items->IsEmpty()) return false;
    TSet<FString> Ids;
    for (const auto& Item : *Items)
    {
        const TSharedPtr<FJsonObject>* Object = nullptr;
        FStop Stop;
        if (!Item.IsValid() || !Item->TryGetObject(Object) || !Object || !Object->IsValid() ||
            !(*Object)->TryGetStringField(TEXT("id"),Stop.Id) || Stop.Id.IsEmpty() || Ids.Contains(Stop.Id) ||
            !ReadPoint(**Object,TEXT("eye"),Stop.Eye) || !ReadPoint(**Object,TEXT("target"),Stop.Target) ||
            Stop.Eye == Stop.Target) return false;
        if ((*Object)->HasField(TEXT("travelFrames")))
        {
            double Count;
            if (!(*Object)->HasTypedField<EJson::Number>(TEXT("travelFrames")) ||
                !(*Object)->TryGetNumberField(TEXT("travelFrames"),Count) || !FMath::IsFinite(Count) ||
                Count < 0 || Count > 4096 || Count != FMath::FloorToDouble(Count) ||
                (Stops.IsEmpty() && Count != 0)) return false;
            Stop.TravelFrames = static_cast<int32>(Count);
        }
        Ids.Add(Stop.Id);
        Stops.Add(MoveTemp(Stop));
    }
    return true;
}

void FRavineRoute::ReportError(const FString& Reason)
{
    UE_LOG(LogTemp, Error, TEXT("GAM3_RAVINE_ROUTE_ERROR %s"), *Reason);
    ExitIfRequested(1);
}

void FRavineRoute::Start(const FString& Path, const FString& Manifest)
{
    if (!Load(Path, Manifest))
    {
        ReportError(FString::Printf(TEXT("Invalid route or pack identity: %s"), *Path));
        return;
    }
    double Seconds;
    if (FParse::Value(FCommandLine::Get(),TEXT("Gam3RavineRouteTimeout="),Seconds) && FMath::IsFinite(Seconds))
        Timeout = FMath::Clamp(Seconds, 1., 3600.);
    MoveTime = FPlatformTime::Seconds();
    Active = true;
}

void FRavineRoute::Fail(const FString& Reason)
{
    Active = false;
    Stop();
    ReportError(Reason);
}

void FRavineRoute::RecordInterval(TArray<TSharedPtr<FJsonValue>>& Intervals, double Now)
{
    Intervals.Add(MakeShared<FJsonValueNumber>((Now-PreviousTime)*1000.));
    Rendered &= RHIGetInterfaceType()!=ERHIInterfaceType::Null && GDynamicRHI && Viewport.IsValid() &&
                !Viewport->bDisableWorldRendering && Draws>PreviousDraws;
    PreviousTime = Now;
    PreviousDraws = Draws;
}

void FRavineRoute::SetNextFlightPose(const FTransform& Origin, double Now)
{
    const FStop& Shot = Stops[Index];
    const int32 Step = TravelIntervals.Num()+1;
    const FVector Local = Step == Shot.TravelFrames ? Shot.Eye :
        FMath::Lerp(Stops[Index-1].Eye, Shot.Eye, double(Step)/Shot.TravelFrames);
    FlightEye = Origin.TransformPosition(Local);
    Camera->SetActorLocationAndRotation(FlightEye, Origin.TransformVector(Shot.Target-Shot.Eye).Rotation());
    MoveTime = PreviousTime = Now;
    PreviousDraws = Draws;
    Moved = true;
}

static TSharedPtr<FJsonObject> ObserverTerrain(int32 Checked,int32 Missing)
{
    auto Object=MakeShared<FJsonObject>();
    Object->SetNumberField(TEXT("checked"),Checked);
    Object->SetNumberField(TEXT("missing"),Missing);
    return Object;
}

void FRavineRoute::Tick(AGam3RavineWorld& Owner, APlayerController* PC)
{
    if (!Active) return;
    const double Now = FPlatformTime::Seconds();
    const FStop& Shot = Stops[Index];
    const FTransform Origin = Owner.GetActorTransform();
    const FVector Eye = Origin.TransformPosition(Shot.Eye);
    const FRotator Aim = (Origin.TransformPosition(Shot.Target)-Eye).Rotation();
    if (Now-MoveTime > Timeout)
    {
        const auto Status = Owner.GetRouteStatus(Eye);
        Fail(FString::Printf(TEXT("Timeout at %s: controller=%d view=%d fine=%d medium=%d horizon=%d close=%d residentPages=%d"),
            *Shot.Id, PC!=nullptr, Camera.IsValid(), Status.Fine, Status.Medium, Status.Horizon, Status.Close, Status.Pages));
        return;
    }
    if (!PC || !PC->IsLocalController() || !PC->PlayerCameraManager) return;
    if (!Camera.IsValid())
    {
        FActorSpawnParameters Spawn;
        Spawn.ObjectFlags |= RF_Transient;
        Camera = Owner.GetWorld()->SpawnActor<ACameraActor>(Eye, Aim, Spawn);
        if (!Camera.IsValid()) { Fail(TEXT("Could not create acceptance camera")); return; }
        Controller = PC;
        OriginalTarget = PC->GetViewTarget();
        AutoCamera = PC->bAutoManageActiveCameraTarget;
        PC->bAutoManageActiveCameraTarget = false;
        auto* Lens = Camera->GetCameraComponent();
        Lens->SetAspectRatio(16.f/9.f);
        Lens->bConstrainAspectRatio = true;
        Lens->bOverrideAspectRatioAxisConstraint = true;
        Lens->AspectRatioAxisConstraint = AspectRatio_MaintainXFOV;
        Lens->SetFieldOfView(FMath::RadiansToDegrees(2.f*FMath::Atan(FMath::Tan(FMath::DegreesToRadians(27.5f))*16.f/9.f)));
        Viewport = Owner.GetWorld()->GetGameViewport();
        if (Viewport.IsValid()) DrawDelegate = Viewport->OnDrawn().AddLambda([this]{ ++Draws; });
    }
    if (Controller.Get()!=PC) { Fail(TEXT("Local route controller changed")); return; }
    if (TravelIntervals.Num() < Shot.TravelFrames)
    {
        if (PC->GetViewTarget()!=Camera.Get() || !PC->PlayerCameraManager->GetCameraLocation().Equals(FlightEye,1.) ||
            !PC->PlayerCameraManager->GetCameraRotation().Equals(Aim,0.1))
        {
            Fail(FString::Printf(TEXT("Player view missed flight tick %d at %s"),TravelIntervals.Num()+1,*Shot.Id));
            return;
        }
        const auto Status = Owner.GetRouteStatus(FlightEye);
        if (Status.Failed) { Fail(FString::Printf(TEXT("Failed native stream request flying to %s"),*Shot.Id)); return; }
        const int32 Terrain = Status.Fine + Status.Medium + Status.Horizon;
        MinTerrain = TravelIntervals.IsEmpty() ? Terrain : FMath::Min(MinTerrain,Terrain);
        MaxTerrain = FMath::Max(MaxTerrain,Terrain);
        if (!Status.Settled) ++PendingFrames;
        TravelChecked+=Status.ObserverChecked;
        TravelMissing+=Status.ObserverMissing;
        CollisionFrames+=Status.ViewerCollision ? 1 : 0;
        RecordInterval(TravelIntervals,Now);
        if (TravelIntervals.Num() < Shot.TravelFrames)
        {
            SetNextFlightPose(Origin,Now);
            return;
        }
        MoveTime = Now;
    }
    if (!Moved)
    {
        Camera->SetActorLocationAndRotation(Eye, Aim);
        PC->SetViewTarget(Camera.Get());
        MoveTime = Now;
        Moved = true;
        return;
    }
    if (PC->GetViewTarget()!=Camera.Get() || !PC->PlayerCameraManager->GetCameraLocation().Equals(Eye,1.) ||
        !PC->PlayerCameraManager->GetCameraRotation().Equals(Aim,0.1)) return;

    const auto S = Owner.GetRouteStatus(Eye);
    if (S.Failed) { Fail(FString::Printf(TEXT("Failed native stream request at %s"),*Shot.Id)); return; }
    const bool AtStop = Shot.Id == TEXT("outside")
        ? S.Fine==0 && S.Medium==0 && S.Horizon==0 && S.Close==0 && S.Pages==0
        : Owner.IsFineTerrainReady(Eye);
    if (!S.Settled || !AtStop)
    {
        Sampling = false;
        Frames.Reset();
        return;
    }
    if (!Sampling)
    {
        SettleMs = (Now-MoveTime)*1000.;
        Sampling = true;
        PreviousTime = Now;
        PreviousDraws = Draws;
        return;
    }
    RecordInterval(Frames,Now);
    if (Frames.Num()<SampleFrames) return;
    auto Result = MakeShared<FJsonObject>();
    Result->SetStringField(TEXT("id"),Shot.Id);
    Result->SetObjectField(TEXT("observerTerrain"),ObserverTerrain(S.ObserverChecked,S.ObserverMissing));
    Result->SetBoolField(TEXT("viewerCellCollision"),S.ViewerCollision);
    Result->SetNumberField(TEXT("fine"),S.Fine);
    Result->SetNumberField(TEXT("medium"),S.Medium);
    Result->SetNumberField(TEXT("horizon"),S.Horizon);
    Result->SetNumberField(TEXT("close"),S.Close);
    if (S.SkylineStands.IsSet()) Result->SetNumberField(TEXT("skylineStands"),S.SkylineStands.GetValue());
    Result->SetNumberField(TEXT("skylinePages"),S.SkylinePages);
    Result->SetNumberField(TEXT("settleMs"),SettleMs);
    Result->SetArrayField(TEXT("frameMs"),MoveTemp(Frames));
    if (Shot.TravelFrames > 0)
    {
        auto Travel = MakeShared<FJsonObject>();
        Travel->SetArrayField(TEXT("frameMs"),MoveTemp(TravelIntervals));
        Travel->SetNumberField(TEXT("minTerrain"),MinTerrain);
        Travel->SetNumberField(TEXT("maxTerrain"),MaxTerrain);
        Travel->SetNumberField(TEXT("pendingFrames"),PendingFrames);
        Travel->SetObjectField(TEXT("observerTerrain"),ObserverTerrain(TravelChecked,TravelMissing));
        Travel->SetNumberField(TEXT("viewerCellCollisionFrames"),CollisionFrames);
        TravelChecked=TravelMissing=CollisionFrames=0;
        Result->SetObjectField(TEXT("travel"),Travel);
        MinTerrain = MaxTerrain = PendingFrames = 0;
    }
    Results.Add(MakeShared<FJsonValueObject>(Result));
    if (++Index==Stops.Num()) { Finish(Owner); return; }
    MoveTime = Now;
    Moved = Sampling = false;
    if (Stops[Index].TravelFrames > 0) SetNextFlightPose(Origin,Now);
}

void FRavineRoute::Finish(const AGam3RavineWorld& Owner)
{
    auto Result = MakeShared<FJsonObject>();
    Result->SetStringField(TEXT("format"),TEXT("gam3-ravine-route-result-v1"));
    Result->SetStringField(TEXT("engine"),TEXT("unreal"));
    Result->SetStringField(TEXT("renderer"),GDynamicRHI ? GDynamicRHI->GetName() : TEXT("unavailable"));
    Result->SetBoolField(TEXT("rendered"),Rendered);
    Result->SetStringField(TEXT("packSha256"),PackHash);
    Result->SetStringField(TEXT("manifestSha256"),ManifestHash);
    Result->SetStringField(TEXT("manifestPath"),ManifestPath);
    if (Viewport.IsValid() && Viewport->Viewport)
    {
        const FIntPoint Size = Viewport->Viewport->GetSizeXY();
        Result->SetArrayField(TEXT("viewport"), {MakeShared<FJsonValueNumber>(Size.X), MakeShared<FJsonValueNumber>(Size.Y)});
    }
    auto Settings = MakeShared<FJsonObject>();
    Settings->SetNumberField(TEXT("fineRadiusM"), Owner.FineRadiusM);
    Settings->SetNumberField(TEXT("mediumRadiusM"), Owner.ProxyRadiusM);
    Settings->SetNumberField(TEXT("horizonRadiusM"), Owner.HorizonRadiusM);
    Settings->SetNumberField(TEXT("maxResidentCells"), Owner.MaxResidentCells);
    Settings->SetNumberField(TEXT("maxCloseTrees"), Owner.MaxCloseTrees);
    Settings->SetNumberField(TEXT("instancesPerTick"), Owner.InstancesPerTick);
    Settings->SetBoolField(TEXT("authoredPalette"), Owner.AuthoredPalette != nullptr);
    Result->SetObjectField(TEXT("settings"), Settings);
    Result->SetArrayField(TEXT("stops"),MoveTemp(Results));
    FString Json;
    const auto Writer = TJsonWriterFactory<TCHAR,TCondensedJsonPrintPolicy<TCHAR>>::Create(&Json);
    FJsonSerializer::Serialize(Result,Writer);
    Active = false;
    Stop();
    UE_LOG(LogTemp, Display, TEXT("GAM3_RAVINE_ROUTE %s"), *Json);
    ExitIfRequested(0);
}

void FRavineRoute::Stop()
{
    if (Viewport.IsValid()) Viewport->OnDrawn().Remove(DrawDelegate);
    DrawDelegate.Reset();
    if (Controller.IsValid() && Camera.IsValid())
    {
        if (Controller->GetViewTarget()==Camera.Get()) Controller->SetViewTarget(OriginalTarget.Get());
        Controller->bAutoManageActiveCameraTarget = AutoCamera;
    }
    if (Camera.IsValid()) Camera->Destroy();
    Camera.Reset();
    Viewport.Reset();
    if (Active)
    {
        Active = false;
        ReportError(TEXT("Game world ended before the ravine route completed"));
    }
}
