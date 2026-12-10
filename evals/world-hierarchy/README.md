# C++ coarse-to-fine world proof

Build and run the standalone C++17 probe with the compiler used for the engine project, or use a local
compiler to run it headlessly.

```sh
c++ -std=c++17 -O2 evals/world-hierarchy/probe.cpp -o /tmp/gam3-world-hierarchy
/tmp/gam3-world-hierarchy --seed 42
/tmp/gam3-world-hierarchy --seed 42 --reverse
/tmp/gam3-world-hierarchy --seed 42 --placements > /tmp/gam3-world-placements.csv
```

The probe covers a 1,024 m square. Four 512 m stand pages supply a shared, interpolated habitat field.
Sixty-four 128 m fine cells sample that field. Each tree uses an indexed four-metre candidate slot and a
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

The stand pages model footprint ownership and source counts. A native engine must still create the canopy
geometry or atlas, make it resident, build collisions where needed, and measure GPU, I/O and render-memory
cost. The controls describe synthetic habitat rather than a particular real forest.
[Production hierarchy and engine mapping](../../docs/hierarchical-world-generation.md)
