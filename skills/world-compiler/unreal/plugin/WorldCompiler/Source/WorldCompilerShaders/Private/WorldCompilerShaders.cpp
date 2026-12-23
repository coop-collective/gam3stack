#include "Interfaces/IPluginManager.h"
#include "Misc/Paths.h"
#include "Modules/ModuleManager.h"
#include "ShaderCore.h"

// Loaded before the first shader compiles, so materials can include "/WorldCompiler/Ground.ush".
class FWorldCompilerShadersModule final : public IModuleInterface
{
	virtual void StartupModule() override
	{
		const TSharedPtr<IPlugin> Plugin = IPluginManager::Get().FindPlugin(TEXT("WorldCompiler"));
		AddShaderSourceDirectoryMapping(TEXT("/WorldCompiler"), FPaths::Combine(Plugin->GetBaseDir(), TEXT("Shaders")));
	}
};
IMPLEMENT_MODULE(FWorldCompilerShadersModule, WorldCompilerShaders);
