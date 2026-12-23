#!/bin/bash
# Run one Python script in the kit project, without a window. Only ever ends the editor it started.
#   ue.sh cmd  script.py [args]   commandlet, no renderer (inventory, edits, saving)
#   ue.sh view script.py [args]   full editor with a renderer, off screen (pictures, mesh building)
set -u
KIT_PROJECT="${KIT_PROJECT:-$(cd "$(dirname "$0")/../../../../.." && pwd)/.gam3/unreal-kit}"
UE_ROOT="${UE_ROOT:-/Users/Shared/Epic Games/UE_5.9}"
ED="$UE_ROOT/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor"
# another program on this machine must not be able to drive this editor through its MCP server
NOMCP="-ini:EditorPerProjectUserSettings:[/Script/ModelContextProtocol.ModelContextProtocolSettings]:bAutoStartServer=False"
# the watchdog ends the editor, and only it, above 20 GB of memory or under 105 GB of free disk (see guard.py)
read -ra GUARD <<<"${KIT_GUARD:---max-gb 20 --min-free-gb 105 --need-free-gb 110 --hold-s 300 --not-while .gam3/unreal/World}"
run() { python3 "$(dirname "$0")/guard.py" "${GUARD[@]}" -- "$ED" "$KIT_PROJECT/WorldKit.uproject" "$@" -unattended -nosplash -nosound -NoLoadStartupPackages "$NOMCP" -NSAppSleepDisabled YES -stdout -FullStdOutLogOutput >"$LOG" 2>&1 & }
mode=$1; shift
LOG="${KIT_LOG:-$KIT_PROJECT/Saved/Logs/kit-$mode.log}"; mkdir -p "$(dirname "$LOG")"
if [ "$mode" = cmd ]; then run -run=pythonscript -script="$*" -nullrhi; else run -ExecCmds="py $*" -RenderOffscreen; fi
pid=$!
echo "watchdog pid $pid, log $LOG"
trap 'kill $pid 2>/dev/null' INT TERM
wait $pid; code=$?
echo "exit $code"; grep -E "guard:|LogPython|Fatal|Assertion" "$LOG" | grep -vE "unloading|init_unreal|test runner|Content Module" | tail -${KIT_TAIL:-15} | cut -c1-300
exit $code
