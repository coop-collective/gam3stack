// World.Shoot: photographs a list of views and quits.
//   -game -WorldShoot=<plan.json>
// plan.json: { "out": DIR, "warm_frames": 40, "settle_frames": 90, "settle_seconds": 6, "max_wait_s": 900, "cvars": {}, "views": [ { "name", "loc": [x,y,z], "rot": [pitch,yaw,roll], "fov", "cvars": {}, "profile": false } ] }
// cvars of a view hold for that view only. profile writes the cost of every GPU pass to the log after the picture.
// A view is captured only after shaders, pipeline states, assets, World Partition cells and textures have all finished
// loading and then stayed finished for settle_frames and settle_seconds, which lets Lumen, TSR and exposure converge. shots.json reports
// how long each view waited, whether it timed out, and the frame and GPU times measured on the last settled frames.
#include "AssetCompilingManager.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "ContentStreaming.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Modules/ModuleManager.h"
#include "PipelineStateCache.h"
#include "RHI.h"
#include "RenderUtils.h"
#include "RenderTimer.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "ShaderCompiler.h"
#include "Tickable.h"
#include "UnrealClient.h"
#include "WorldPartition/WorldPartitionSubsystem.h"

DEFINE_LOG_CATEGORY_STATIC(LogWorldShoot, Log, All);

namespace
{
	/** Old, when given, receives the values that were replaced. */
	void ApplyCVars(const TSharedPtr<FJsonObject>& Object, TMap<FString, FString>* Old = nullptr)
	{
		const TSharedPtr<FJsonObject>* CVars = nullptr; if (!Object->TryGetObjectField(TEXT("cvars"), CVars)) return;
		for (const auto& Pair : (*CVars)->Values)
		{
			const FString Name(*Pair.Key); FString Value; if (!Pair.Value->TryGetString(Value)) continue;
			if (IConsoleVariable* Variable = IConsoleManager::Get().FindConsoleVariable(*Name)) { if (Old && !Old->Contains(Name)) Old->Add(Name, Variable->GetString()); Variable->Set(*Value, ECVF_SetByConsole); }
			else GEngine->Exec(nullptr, *FString::Printf(TEXT("%s %s"), *Name, *Value));
		}
	}
	FVector ReadVector(const TSharedPtr<FJsonObject>& O, const TCHAR* Field) { const auto& V = O->GetArrayField(Field); return FVector(V[0]->AsNumber(), V[1]->AsNumber(), V[2]->AsNumber()); }

	void LogFeatures()
	{
		const EShaderPlatform P = GMaxRHIShaderPlatform;
		const auto CVar = [](const TCHAR* Name) { const IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(Name); return V ? V->GetString() : FString(TEXT("absent")); };
		UE_LOG(LogWorldShoot, Display, TEXT("FEATURES adapter=%s platform=%s nanite=%d nanite_tessellation=%d vsm=%d rt_supported=%d rt_enabled=%d inline_rt=%d atomic64=%d lumen_hwrt=%s lumen_gi=%s vt=%s substrate=%s"),
			*GRHIAdapterName, *LegacyShaderPlatformToShaderFormat(P).ToString(), UseNanite(P), UseNaniteTessellation(), UseVirtualShadowMaps(P), GRHISupportsRayTracing, IsRayTracingEnabled(), GRHISupportsInlineRayTracing, GRHISupportsAtomicUInt64,
			*CVar(TEXT("r.Lumen.HardwareRayTracing")), *CVar(TEXT("r.DynamicGlobalIlluminationMethod")), *CVar(TEXT("r.VirtualTextures")), *CVar(TEXT("r.Substrate")));
	}

	class FShooter final : public FTickableGameObject
	{
	public:
		explicit FShooter(TSharedPtr<FJsonObject> InPlan) : Plan(InPlan), Views(InPlan->GetArrayField(TEXT("views")))
		{
			Plan->TryGetNumberField(TEXT("warm_frames"), Warm); Plan->TryGetNumberField(TEXT("settle_frames"), Settle); Plan->TryGetNumberField(TEXT("settle_seconds"), SettleSeconds); Plan->TryGetNumberField(TEXT("max_wait_s"), MaxWait); Out = Plan->GetStringField(TEXT("out"));
		}
		virtual ETickableTickType GetTickableTickType() const override { return ETickableTickType::Always; }
		virtual bool IsTickableWhenPaused() const override { return true; }
		virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(FWorldShooter, STATGROUP_Tickables); }

		virtual void Tick(float Delta) override
		{
			UWorld* World = nullptr; for (const FWorldContext& Context : GEngine->GetWorldContexts()) if (Context.WorldType == EWorldType::Game) World = Context.World();
			APlayerController* Player = World ? World->GetFirstPlayerController() : nullptr; if (bDone || !Player || !World->HasBegunPlay()) return;
			if (Index < 0) { LogFeatures(); ApplyCVars(Plan); Next(World, Player); return; }
			++Frames; const double Now = FPlatformTime::Seconds(), Waited = Now - Started; const float Ms = float((Now - Last) * 1000); Last = Now;
			if (bRequested) { if (!FScreenshotRequest::IsScreenshotRequested() && ++Held == 4 && bProfile) GEngine->Exec(World, TEXT("ProfileGPU")); if (Held > (bProfile ? 30 : 3)) { Report(); Next(World, Player); } return; }

			TArray<FString> Busy;
			if (GShaderCompilingManager && GShaderCompilingManager->GetNumRemainingJobs() > 0) Busy.Add(FString::Printf(TEXT("%d shader jobs"), GShaderCompilingManager->GetNumRemainingJobs()));
			if (const int32 N = FAssetCompilingManager::Get().GetNumRemainingAssets()) Busy.Add(FString::Printf(TEXT("%d assets"), N));
			if (const uint32 N = PipelineStateCache::NumActivePrecacheRequests()) Busy.Add(FString::Printf(TEXT("%u pipelines"), N));
			if (UWorldPartitionSubsystem* Partition = World->GetSubsystem<UWorldPartitionSubsystem>()) if (!Partition->IsAllStreamingCompleted()) Busy.Add(TEXT("world cells"));
			if (const int32 N = IStreamingManager::Get().GetTextureStreamingManager().GetNumWantingResources(); N > 0 && Waited < 60) Busy.Add(FString::Printf(TEXT("%d textures"), N));
			if (Frames < Warm) Busy.Add(TEXT("warming"));

			if (!Busy.IsEmpty() && Waited < MaxWait)
			{
				Quiet = 0; Cost.Reset(); Gpu.Reset(); if (Now - Told > 15) { Told = Now; UE_LOG(LogWorldShoot, Display, TEXT("%s waiting %.0f s: %s"), *Name, Waited, *FString::Join(Busy, TEXT(", "))); }
				return;
			}
			bTimedOut = !Busy.IsEmpty(); Cost.Add(Ms); Gpu.Add(FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()));
			if (Quiet++ == 0) Calm = Now;
			// Shadow pages drawn while the ground was still streaming in stay cached. Drop them once everything has arrived.
			if (IConsoleVariable* Cache = IConsoleManager::Get().FindConsoleVariable(TEXT("r.Shadow.Virtual.Cache"))) { if (Quiet == Settle / 3) { bCache = Cache->GetBool(); Cache->Set(0, ECVF_SetByConsole); } else if (Quiet == Settle / 3 + 10 && bCache) Cache->Set(1, ECVF_SetByConsole); }
			if (Quiet < Settle || Now - Calm < SettleSeconds) return;
			// Fine texture detail of things seen for the first time still arrives after the streaming manager calls itself done, and rock looks
			// melted without it. So every view is visited twice, and the second visit is photographed.
			if (!bSeen) { bSeen = true; Look(Player); return; }
			File = FPaths::ConvertRelativePathToFull(Out / Name + TEXT(".png")); FScreenshotRequest::RequestScreenshot(File, false, false); bRequested = true; Held = 0; Wait = Waited;
		}

	private:
		static float Median(TArray<float> V) { if (V.IsEmpty()) return 0; if (V.Num() > 40) V.RemoveAt(0, V.Num() - 40); V.Sort(); return V[V.Num() / 2]; }
		void Next(UWorld* World, APlayerController* Player)
		{
			if (++Index >= Views.Num())
			{
				TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>(); Root->SetArrayField(TEXT("shots"), Results); FString Text; FJsonSerializer::Serialize(Root, TJsonWriterFactory<>::Create(&Text));
				FFileHelper::SaveStringToFile(Text, *(Out / TEXT("shots.json"))); bDone = true; UE_LOG(LogWorldShoot, Display, TEXT("SHOOT DONE %d views"), Views.Num()); FPlatformMisc::RequestExit(false, TEXT("WorldShoot")); return;
			}
			const TSharedPtr<FJsonObject> View = Views[Index]->AsObject(); for (const auto& Pair : Before) if (IConsoleVariable* Variable = IConsoleManager::Get().FindConsoleVariable(*Pair.Key)) Variable->Set(*Pair.Value, ECVF_SetByConsole); Before.Reset(); ApplyCVars(View, &Before); bProfile = false; View->TryGetBoolField(TEXT("profile"), bProfile); Name = View->GetStringField(TEXT("name")); const FVector At = ReadVector(View, TEXT("loc")), Turn = ReadVector(View, TEXT("rot"));
			if (!Camera.IsValid()) { FActorSpawnParameters Params; Params.ObjectFlags |= RF_Transient; Camera = World->SpawnActor<ACameraActor>(At, FRotator(Turn.X, Turn.Y, Turn.Z), Params); }
			Camera->SetActorLocationAndRotation(At, FRotator(Turn.X, Turn.Y, Turn.Z)); double Fov = 70; View->TryGetNumberField(TEXT("fov"), Fov); Camera->GetCameraComponent()->SetFieldOfView(Fov); Camera->GetCameraComponent()->bConstrainAspectRatio = false;
			Player->SetViewTargetWithBlend(Camera.Get(), 0); if (APawn* Pawn = Player->GetPawn()) { Pawn->SetActorLocation(At); Pawn->SetActorHiddenInGame(true); }
			bSeen = false; Look(Player);
		}
		void Look(APlayerController* Player) { Player->PlayerCameraManager->SetGameCameraCutThisFrame(); Frames = Quiet = 0; bRequested = false; Started = Last = Told = FPlatformTime::Seconds(); Cost.Reset(); Gpu.Reset(); }
		void Report()
		{
			TSharedRef<FJsonObject> Row = MakeShared<FJsonObject>(); Row->SetStringField(TEXT("name"), Name); Row->SetStringField(TEXT("file"), File); Row->SetNumberField(TEXT("waited_s"), Wait); Row->SetBoolField(TEXT("timed_out"), bTimedOut);
			Row->SetNumberField(TEXT("frame_ms"), Median(Cost)); Row->SetNumberField(TEXT("gpu_ms"), Median(Gpu)); Results.Add(MakeShared<FJsonValueObject>(Row));
			UE_LOG(LogWorldShoot, Display, TEXT("SHOT %s waited %.1f s, frame %.1f ms, gpu %.1f ms%s -> %s"), *Name, Wait, Median(Cost), Median(Gpu), bTimedOut ? TEXT(", TIMED OUT") : TEXT(""), *File);
		}

		TSharedPtr<FJsonObject> Plan; TArray<TSharedPtr<FJsonValue>> Views, Results; TWeakObjectPtr<ACameraActor> Camera;
	TMap<FString, FString> Before; bool bProfile = false; FString Out, Name, File; TArray<float> Cost, Gpu; int32 Warm = 40, Settle = 90, Index = -1, Frames = 0, Quiet = 0, Held = 0;
		double MaxWait = 900, Started = 0, Last = 0, Told = 0, Wait = 0, Calm = 0, SettleSeconds = 6; bool bSeen = false, bCache = true, bRequested = false, bTimedOut = false, bDone = false;
	};
}

class FWorldCompilerModule final : public IModuleInterface
{
	virtual void StartupModule() override
	{
		FString File, Text; if (!FParse::Value(FCommandLine::Get(), TEXT("-WorldShoot="), File)) return;
		TSharedPtr<FJsonObject> Plan; if (!FFileHelper::LoadFileToString(Text, *File) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Plan)) { UE_LOG(LogWorldShoot, Error, TEXT("Cannot read %s"), *File); return; }
		Shooter = MakeUnique<FShooter>(Plan);
	}
	virtual void ShutdownModule() override { Shooter.Reset(); }
	TUniquePtr<FShooter> Shooter;
};
IMPLEMENT_MODULE(FWorldCompilerModule, WorldCompiler);
