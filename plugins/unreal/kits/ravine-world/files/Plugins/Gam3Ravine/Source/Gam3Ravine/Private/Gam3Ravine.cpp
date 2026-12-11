#include "Modules/ModuleManager.h"
#include "Gam3RavineWorld.h"
#include "RavineRoute.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

class FGam3RavineModule final : public IModuleInterface
{
    FDelegateHandle Handle;
    FString RoutePath;
public:
    void StartupModule() override
    {
        if (!FParse::Value(FCommandLine::Get(), TEXT("Gam3RavineRoute="), RoutePath)) return;
        Handle = FWorldDelegates::OnWorldInitializedActors.AddLambda([this](const FActorsInitializedParams& Params)
        {
            UWorld* World = Params.World;
            if (!World || !World->IsGameWorld() || RoutePath.IsEmpty()) return;
            // A command-line invocation owns one route, including when play subsequently travels to another map.
            const FString Path = MoveTemp(RoutePath);
            AGam3RavineWorld* Driver = nullptr;
            for (TActorIterator<AGam3RavineWorld> It(World); It; ++It)
            {
                if (Driver) { FRavineRoute::ReportError(TEXT("Route requires a single ravine world actor")); return; }
                Driver = *It;
            }
            if (!Driver)
            {
                FActorSpawnParameters Spawn;
                Spawn.ObjectFlags |= RF_Transient;
                Driver = World->SpawnActor<AGam3RavineWorld>(FVector::ZeroVector, FRotator::ZeroRotator, Spawn);
            }
            if (!Driver) { FRavineRoute::ReportError(TEXT("Could not create route world actor")); return; }
            FString Directory;
            if (FParse::Value(FCommandLine::Get(), TEXT("Gam3RavineRoutePack="), Directory)) Driver->WorldDirectory = Directory;
            Driver->ConfigureAcceptanceRoute(Path);
        });
    }
    void ShutdownModule() override
    {
        FWorldDelegates::OnWorldInitializedActors.Remove(Handle);
    }
};
IMPLEMENT_MODULE(FGam3RavineModule, Gam3Ravine)
