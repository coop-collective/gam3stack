using UnrealBuildTool;
public class WorldCompiler : ModuleRules
{
	public WorldCompiler(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "PCG" });
		PrivateDependencyModuleNames.AddRange(new string[] { "Json", "RenderCore", "RHI", "Renderer", "Landscape" });
	}
}
