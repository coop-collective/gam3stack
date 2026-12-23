using UnrealBuildTool;
public class WorldCompilerShaders : ModuleRules
{
	public WorldCompilerShaders(ReadOnlyTargetRules Target) : base(Target)
	{
		PrivateDependencyModuleNames.AddRange(new string[] { "Core", "Projects", "RenderCore" });
	}
}
