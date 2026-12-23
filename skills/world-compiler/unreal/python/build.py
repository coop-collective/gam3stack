"""Entry point inside the editor. ue.mjs writes the context file and starts the editor with this script."""
import importlib.util
import json
import os
import sys
import time
import traceback

import unreal

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
from world.stage import ASSETS, World, heartbeat, read_json, Timer  # noqa: E402

LEVELS = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)


def load_everything():
    """Bring in every World Partition actor, so that stages can see and replace what earlier ones made."""
    library = unreal.WorldPartitionBlueprintLibrary
    result = library.get_actor_descs()
    descs = result[1] if isinstance(result, tuple) else result
    if descs:
        library.load_actors([d.guid for d in descs])


def main(context):
    context["_pack"] = read_json(os.path.join(context["packDir"], "pack.json"))
    context["_kit"] = read_kit(context.get("kit"))
    level, report, timer = context["level"], [], Timer()
    heartbeat(context, "open level", 3000)  # the first time, every mesh is built
    # A full build starts from an empty partitioned level, so nothing can be left over from an earlier world.
    if context["fresh"] or not ASSETS.does_asset_exist(level):
        if ASSETS.does_asset_exist(level):
            LEVELS.load_level("/Engine/Maps/Entry")
            ASSETS.delete_asset(level)
        if not LEVELS.new_level(level, True):
            raise RuntimeError(f"could not create {level}")
    elif not unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world().get_path_name().startswith(level + "."):
        LEVELS.load_level(level)
        load_everything()
        unreal.WorldCompilerEditorLibrary.finish_compiling()  # here and not in the first stage, whose own limit is short
    report.append({"stage": "open level", "seconds": timer.lap()})
    good = True
    for path in context["stages"]:
        name = os.path.basename(path)[:-3].split("-", 1)[-1]
        world = World(context, name)
        spec = importlib.util.spec_from_file_location("world_stage_" + name.replace("-", "_"), path)
        module = importlib.util.module_from_spec(spec)
        row = {"stage": name, "file": path}
        try:
            spec.loader.exec_module(module)
            world.limit = getattr(module, "LIMIT", 300)
            world.progress("started")
            world.clear()
            row["result"] = module.run(world)
        except Exception:
            row["error"] = traceback.format_exc()
            unreal.log_error(f"[world:{name}] failed\n{row['error']}")
            good = False
        row["seconds"] = timer.lap()
        # Saved after every stage, so that a build that is stopped, by the watchdog for example, keeps what it finished.
        heartbeat(context, name, 1800, "compiling and saving")
        unreal.WorldCompilerEditorLibrary.finish_compiling()
        unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
        unreal.SystemLibrary.collect_garbage()
        row["save_seconds"] = timer.lap()
        report.append(row)
        world.log(f"{'done' if 'error' not in row else 'FAILED'} in {row['seconds']} s")
        if not good and not os.environ.get("WORLD_KEEP_GOING"):
            break
    with open(context["report"], "w", encoding="utf-8") as f:
        json.dump({"ok": good, "stages": report}, f, indent=1, default=str)
    heartbeat(context, "idle", 0, "build " + ("ok" if good else "FAILED"))
    unreal.log(f"[world] build {'ok' if good else 'FAILED'}")


def read_kit(path):
    """Role -> list of entries, whatever way round the manifest is written."""
    if not path or not os.path.exists(path):
        return {}
    data = read_json(path)
    roles = data.get("roles", data)
    return {k: v if isinstance(v, list) else [v] for k, v in roles.items() if isinstance(v, (list, dict))}



def attempt(context):
    try:
        main(context)
    except Exception:
        unreal.log_error("[world] build FAILED\n" + traceback.format_exc())
        with open(context["report"], "w", encoding="utf-8") as f:
            json.dump({"ok": False, "error": traceback.format_exc()}, f)


def watch(folder):
    """Work on stages without restarting the editor: write stage names, separated by commas, to FOLDER/run; write quit to stop."""
    request = os.path.join(folder, "run")
    if os.path.exists(request):  # left by an earlier session
        os.remove(request)
    unreal.log(f"[world] watching {request}")
    while True:
        time.sleep(0.5)
        if not os.path.exists(request):
            continue
        with open(request, encoding="utf-8") as f:
            names = [n for n in f.read().strip().split(",") if n]
        os.remove(request)
        if names == ["quit"]:
            return
        for module in [m for m in sys.modules if m == "world" or m.startswith("world.")]:
            del sys.modules[module]
        global World, Timer, heartbeat
        from world.stage import Timer, World, heartbeat
        context = read_json(os.environ["WORLD_CONTEXT"])
        context["fresh"], context["stages"] = False, [p for p in context["all"] if os.path.basename(p)[:-3].split("-", 1)[-1] in names]
        attempt(context)


CONTEXT = read_json(os.environ["WORLD_CONTEXT"])
if CONTEXT["stages"]:
    attempt(CONTEXT)
if os.environ.get("WORLD_WATCH"):
    watch(os.environ["WORLD_WATCH"])
