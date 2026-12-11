#!/bin/sh
set -eu

density_views=
ground_mode=
case "${1:-}" in
  --match-density)
    if [ "$#" -lt 5 ]; then
      >&2 printf '%s\n' 'Usage: sh run-metal-ravine.sh --match-density CAMERAS.json SOURCE.glb PACK GLB_OR_ATLAS_JSON [...]'
      exit 1
    fi
    density_views=$2
    export GAM3_METAL_REFERENCE="$3"
    shift 3
    ;;
  --ground|--ground-subcells)
    ground_mode=$1
    shift
    ;;
esac
if [ "$#" -lt 2 ]; then
  >&2 printf '%s\n' 'Usage: sh run-metal-ravine.sh [--ground | --ground-subcells] PACK GLB [GLB_OR_ATLAS_JSON ...]'
  exit 1
fi

source_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/gam3-metal-ravine.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
pack=$1
shift

metal_tools=$(dirname "$(xcrun --sdk macosx --find metal)")
gpu_arch=$("$metal_tools/metal-arch" --default)
if [ -n "$density_views" ]; then
  node "$source_dir/prepare-metal-ravine.mjs" --density-views "$density_views" -- "$pack" "$scratch/fixture" "$@"
else
  node "$source_dir/prepare-metal-ravine.mjs" $ground_mode -- "$pack" "$scratch/fixture" "$@"
fi
"$metal_tools/metal" -c "$source_dir/ravine-horizon.metal" -o "$scratch/ravine-horizon.air"
"$metal_tools/metallib" "$scratch/ravine-horizon.air" -o "$scratch/ravine-horizon.metallib"
cp "$source_dir/ravine-horizon.mtlp-json" "$scratch/"
(
  cd "$scratch"
  "$metal_tools/metal-tt" -target air64-apple-macos26.0 -arch "$gpu_arch" \
    ravine-horizon.metallib ravine-horizon.mtlp-json -o ravine-horizon.binary.metallib >&2
)
xcrun swiftc -O "$source_dir/metal-ravine.swift" -o "$scratch/metal-ravine"
"$scratch/metal-ravine" "$scratch/ravine-horizon.metallib" "$scratch/ravine-horizon.binary.metallib" "$scratch/fixture" "$@"
