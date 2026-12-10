# C++ coarse-to-fine world proof

Build and run the standalone C++17 probe with the compiler used for the engine project, or use a local
compiler to run it headlessly.

```sh
c++ -std=c++17 -O2 evals/world-hierarchy/probe.cpp -o /tmp/gam3-world-hierarchy
/tmp/gam3-world-hierarchy --seed 42
/tmp/gam3-world-hierarchy --seed 42 --reverse
/tmp/gam3-world-hierarchy --seed 42 --placements > /tmp/gam3-world-placements.csv
/tmp/gam3-world-hierarchy --seed 42 --size-m 8192
/tmp/gam3-world-hierarchy --seed 42 --size-m 16384
```

The default test covers a 1,024 m square with four 512 m stand pages and 64 finer 128 m cells.
The fine cells sample a shared habitat field interpolated across stands. Each tree uses an indexed four-metre candidate slot and a
seeded jitter within that slot. A candidate is accepted only when no eligible neighbor within three metres
outranks it. That local rule has bounded support, so a one-slot halo suffices. Cells emit only their own
anchors and carry stable species and height variation. Coordinates in the CSV are horizontal centimetres
with a fixed world origin. The engine samples terrain elevation and maps species IDs to local assets.

The probe provisions each stand's coarse coverage as independent child slots before replay. At each route
tick it activates at most two requested fine cells. Unready cells keep their coarse slot. Evicted fine cells
return that footprint to the coarse page. Re-entered cells regenerate and compare against the baked rows.
The proof checks unique ownership, minimum spacing and exactly one source footprint selection per tile.

Seed 42 produced 13,939 trees, with roughly 308 stems per forested hectare and 12 per open hectare. Across
the out-and-back route, peak fine residency was 10 cells and 1,719 source trees. The probe exercised 60
waiting cell-ticks backed by coarse coverage, 20 proxy restorations and nine fine-cell rebuilds. Forward
and reverse bake orders produced identical placement rows.

Use `--size-m` in multiples of 1,024 m to test map scale at the same local grid and activation budget.
The seed 42 CPU runs produced the following totals. Fine residency refers to the modeled active records
along the particular out-and-back route. The offline verifier retains the baked source data for comparison.

| Square width | Fine cells | Coarse pages | Source trees | Peak fine cells | Peak fine-tree records |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.024 km | 64 | 4 | 13,939 | 10 | 1,719 |
| 8.192 km | 4,096 | 256 | 1,448,308 | 10 | 4,940 |
| 16.384 km | 16,384 | 1,024 | 5,303,789 | 10 | 4,453 |

The 8.192 km forward and reverse builds produced identical reports, including the placement digest. Its
forest regions averaged roughly 307 stems per hectare. Peak route residency depends on the local habitat
the camera traverses, so different map extents can give different peaks even with the same activation rules.

The stand pages model footprint ownership and source counts. A native engine must still create the canopy
geometry or atlas, make it resident, build collisions where needed, and measure GPU, I/O and render-memory
cost. The controls describe synthetic habitat rather than a particular real forest.
[Production hierarchy and engine mapping](../../docs/hierarchical-world-generation.md)
