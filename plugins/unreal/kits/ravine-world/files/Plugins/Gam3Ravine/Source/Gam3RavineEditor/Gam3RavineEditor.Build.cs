using UnrealBuildTool;

public class Gam3RavineEditor : ModuleRules
{
    public Gam3RavineEditor(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PrivateDependencyModuleNames.AddRange(new[] {
            "Core", "CoreUObject", "Engine", "UnrealEd", "AssetTools", "AssetRegistry", "Json",
            "MaterialEditor", "MeshDescription", "InterchangeEngine", "PCG", "Gam3Ravine"
        });
    }
}
