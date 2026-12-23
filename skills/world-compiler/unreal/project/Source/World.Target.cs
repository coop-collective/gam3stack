using UnrealBuildTool;
public class WorldTarget : TargetRules
{
	public WorldTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game; DefaultBuildSettings = BuildSettingsVersion.Latest; IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("World");
	}
}
