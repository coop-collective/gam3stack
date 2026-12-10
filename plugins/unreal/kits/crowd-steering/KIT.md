# crowd-steering

An optional Mass simulation processor for planar crowds. Each entity moves toward a world-space goal
and steers away from nearby entities. The processor updates `FTransformFragment` in PrePhysics.
The Mass Swarm render processor can draw those transforms in PostPhysics.

## Wire it up

Install `mass-swarm` and `crowd-steering` into the same game module. Follow the Mass Swarm steps for
`Build.cs`, MassGameplay and mesh settings. An entity opts in by having both `FTransformFragment` and
`FGam3CrowdSteeringFragment`. Add `FGam3SwarmVisualFragment` when the entity should be drawn. Give the
steering processor ownership of that entity's XY movement.

For a quick visible test, call this from a native world subsystem's game-thread setup outside Mass processing
in a game or PIE world. Retain the returned handles in the owning subsystem. The renderer reads these Mass
entities through their visual fragment and draws them as instances.

```cpp
#include "Gam3CrowdSteering/Gam3CrowdSteeringProcessor.h"
#include "Gam3Swarm/Gam3SwarmFragments.h"
#include "Mass/EntityFragments.h"
#include "MassEntityManager.h"

TArray<FMassEntityHandle> SpawnSteeringExample(FMassEntityManager& Manager)
{
    const TArray<const UScriptStruct*> Fragments = {
        FTransformFragment::StaticStruct(),
        FGam3CrowdSteeringFragment::StaticStruct(),
        FGam3SwarmVisualFragment::StaticStruct(),
    };
    const FMassArchetypeHandle Archetype = Manager.CreateArchetype(Fragments);
    TArray<FMassEntityHandle> Agents;
    const auto CreationContext = Manager.BatchCreateEntities(Archetype, 500, Agents);
    for (int32 Index = 0; Index < Agents.Num(); ++Index)
    {
        const FMassEntityHandle Entity = Agents[Index];
        const FVector Start(-4000.0 + (Index % 25) * 150.0, (Index / 25 - 10) * 150.0, 100.0);
        Manager.GetFragmentDataChecked<FTransformFragment>(Entity).SetTransform(FTransform(Start));
        Manager.GetFragmentDataChecked<FGam3CrowdSteeringFragment>(Entity).Goal = FVector2D(2000, 0);
    }
    return Agents;
}
```

The full archetype is created in a batch. The creation context defers Mass observers until all initial
values are set. On teardown, destroy the surviving handles with `BatchDestroyEntities` outside processing.
Inside a Mass processor, defer entity composition and lifetime changes through its command buffer.
`gam3.swarm.spawn` creates drifting test entities, which the crowd processor skips.
[Mass batch creation](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/MassEntity/FMassEntityManager/BatchCreateEntities)

## Tune movement

Distances are in centimetres and speeds are in centimetres per second. The fragment defaults to 300
maximum speed, a 300 cm arrival radius, a 150 cm separation radius and 120 separation speed. Outside
the arrival radius an isolated agent moves at full speed. Inside it, speed falls with distance and
the final step is capped at the goal. A neighbor's push falls to zero at the separation radius.
Agents at the same position get opposing directions from their IDs. Total speed remains capped.
Set separation speed to zero to use arrival alone. Agents can keep moving at their goal when nearby
agents push them.

The grid takes one position snapshot per step and visits neighboring cells in signed Y, X order,
then agents in handle order within a cell. Deterministic results assume the same IDs, positions, goals,
settings and time steps. The 150 cm grid also accepts separation radii spanning multiple cells.
Crowds that pile into one small region can still incur quadratic pair checks.

If choosing destinations is expensive, assign agents to buckets by stable ID modulo the number of
buckets. Refresh one bucket's goals each simulation tick, keeping each goal until its next refresh.
Continue steering against the full position snapshot every step. This keeps the time-sliced decisions
independent of neighbor sampling.

The processor preserves Z and operates on XY distance. Give agents on separate floors separate
simulations if they should ignore each other. On obstructed levels, supply waypoints and ground
movement from the game.

## Standalone measurement

Apple M5 Max, Apple Clang 21 with `-O3`. Seed 42, uniform starting positions averaging one agent per
200 × 200 cm, destinations mirrored across the starting square's center. After 5 warm-up steps, the
probe took 25 samples with a fixed 1/60-second simulation step. Every sample includes filling and sorting
the grid, computing velocities and stepping positions.

| Agents | Median simulation step (ms) | 95th percentile (ms) |
| --- | --- | --- |
| 500 | 0.123 | 0.131 |
| 5,000 | 2.12 | 2.24 |
| 50,000 | 30.04 | 31.47 |
| 100,000 | 67.10 | 70.92 |

In Unreal Insights, capture CPU events for the same warmed scenario with the same crowd size and seed.
`Gam3CrowdSteering` covers the Mass queries, grid and transform updates. Sum `Gam3SwarmInstanceUpdate`
across mesh batches in a frame to measure the game-thread instance changes. Older Mass Swarm installs
can already report their full render processor cost with `gam3.swarm.stats`. For GPU upload and rendering
costs, use render-thread and GPU traces on the target device. The earlier engine measurements used test
drift. [Mass Swarm measurements](../mass-swarm/KIT.md#measured-ue-59-linux-rtx-pro-6000)

Run this from the gam3stack checkout.

```sh
kit=plugins/unreal/kits/crowd-steering
build_dir=$(mktemp -d)
clang++ -std=c++17 -O3 -I "$kit/files/Source/__GAM3_MODULE__/Gam3CrowdSteering" \
  "$kit/tests/crowd-steering.test.cpp" -o "$build_dir/crowd-bench"
"$build_dir/crowd-bench" --benchmark
```
