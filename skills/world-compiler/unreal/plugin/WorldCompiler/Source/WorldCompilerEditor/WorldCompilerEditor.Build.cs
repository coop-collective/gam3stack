using UnrealBuildTool;
public class WorldCompilerEditor : ModuleRules
{
	public WorldCompilerEditor(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "WorldCompiler" });
		PrivateDependencyModuleNames.AddRange(new string[] { "UnrealEd", "AssetRegistry", "ImageCore", "MeshDescription", "StaticMeshDescription", "Landscape", "PCG", "RHI", "RenderCore" });
	}
}
