#pragma once

#include "CoreMinimal.h"

class AGam3RavineWorld;
class ACameraActor;
class APlayerController;
class UGameViewportClient;
class FJsonValue;

struct FRavineRouteStatus
{
    int32 Fine = 0, Medium = 0, Horizon = 0, Close = 0, Pages = 0, SkylinePages=0;
    TOptional<int32> SkylineStands;
    int32 ObserverChecked=0, ObserverMissing=0;
    bool ViewerCollision=false;
    bool Settled = false, Failed = false;
};

// One transient view target drives the same PlayerCameraManager used by normal play.
class FRavineRoute
{
public:
    void Start(const FString& Path, const FString& Manifest);
    void Tick(AGam3RavineWorld& Owner, APlayerController* PC);
    void Stop();
    static void ReportError(const FString& Reason);
private:
    struct FStop { FString Id; FVector Eye, Target; int32 TravelFrames = 0; };
    void Fail(const FString& Reason);
    bool Load(const FString& Path, const FString& Manifest);
    void Finish(const AGam3RavineWorld& Owner);
    void SetNextFlightPose(const FTransform& Origin, double Now);
    void RecordInterval(TArray<TSharedPtr<FJsonValue>>& Intervals, double Now);

    TArray<FStop> Stops;
    TArray<TSharedPtr<FJsonValue>> Results, Frames, TravelIntervals;
    FString PackHash, ManifestHash, ManifestPath;
    TWeakObjectPtr<ACameraActor> Camera;
    TWeakObjectPtr<AActor> OriginalTarget;
    TWeakObjectPtr<APlayerController> Controller;
    TWeakObjectPtr<UGameViewportClient> Viewport;
    FDelegateHandle DrawDelegate;
    FVector FlightEye = FVector::ZeroVector;
    int32 Index = 0, SampleFrames = 8;
    int32 MinTerrain = 0, MaxTerrain = 0, PendingFrames = 0;
    int32 TravelChecked=0, TravelMissing=0, CollisionFrames=0;
    uint64 Draws = 0, PreviousDraws = 0;
    double Timeout = 300., MoveTime = 0., PreviousTime = 0., SettleMs = 0.;
    bool Active = false, Moved = false, Sampling = false, Rendered = true, AutoCamera = false;
};
