using UnrealBuildTool;

public class Gam3Ravine : ModuleRules
{
    public Gam3Ravine(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "PCG" });
        PrivateDependencyModuleNames.AddRange(new[] { "Json", "ProceduralMeshComponent", "RHI" });
        AddEngineThirdPartyPrivateStaticDependencies(Target, "OpenSSL");
    }
}
