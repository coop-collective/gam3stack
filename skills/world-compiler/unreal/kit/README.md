# Unreal asset kit

World-building agents ask for an asset by role ("cliff_large", "fern") and get a path with the facts needed to place it. `viewed` says whether it was judged in a lit render.

| File | What it is |
|---|---|
| `manifest.json` | Role to assets: path, size in metres, pivot, triangles, biomes, exposed cliff face, grade, source, licence, NoAI flag |
| `FAB.md` | How to download the same assets with your own Fab account |
| `GAPS.md` | What is missing, worst first, and what would fill it |
| `curate.json`, `fab_listings.json`, `cc0.json` | The choices, the listing data and the CC0 list the manifest is built from |
| `scripts/` | See below |

No asset file is stored here, only paths and facts about them. The assets are in the git-ignored project `.gam3/unreal-kit`.

## Using it

Entries are in order of preference. `exposed_face` says which way the scanned side of a cliff looks, in the asset's own axes; turn that side outwards. `rock_set` groups cliffs and boulders whose rock type and colour match, judged by eye; keep one rock face to one set. `viewed: false` means the asset is present and measured but nobody has judged a lit picture of it yet. An axis of `null` means every side can be seen. In Megascans packed maps (`_ORDp`) blue is displacement, not metal.

## Scripts

| Script | Use |
|---|---|
| `ue.sh` | Runs a Python script in the kit project without a window, always through `guard.py` |
| `guard.py` | Ends the editor it started above 20 GB of memory or under 105 GB of free disk |
| `clone_sources.py` | Rebuilds the kit project from local projects, copying only what the manifest needs |
| `fetch_cc0.py`, `import_cc0.py` | Downloads and imports the Poly Haven assets. No account |
| `setup_kit.py` | After a Fab download: finds the assets, applies the settings, lists what is missing |
| `studio.py`, `sheet.py` | Takes the review pictures and lays them out |
| `build_manifest.py` | Measures the chosen assets and writes `manifest.json` |
| `fab_lookup.py` | Finds the listing that carries a Megascans ID. It never guesses |
| `grow_trees.py` | Grows trees with Unreal's Procedural Vegetation Editor. **Do not run it as it is:** its one run used 83 GB of memory |

## Licences

Read on 22 December 2026. This is a summary, not legal advice.

| `licence` in the manifest | Assets | Use in a game or video | Pass on the files |
|---|---|---|---|
| `cc0` | Poly Haven | Yes | Yes. [CC0](https://polyhaven.com/license) |
| `fab-standard` | Quixel Megascans, European Hornbeam, Megaplants | Yes | No |
| `epic-content` | Rural Australia (not in the manifest yet), listed on Fab under "UE Marketplace License" | Not confirmed: I could not read the licence text at <https://www.unrealengine.com/eula/content> | Treat as no |
| `epic-engine-content` | Anything grown from (none yet) the samples in Unreal's Procedural Vegetation Editor | Not confirmed: check the Unreal Engine EULA | Treat as no |

**Fab Standard License.** The [Fab EULA page](https://www.fab.com/eula) says you may not "Resell or redistribute the asset for free on a standalone basis or allow others to do the same". It says you may "Share the asset (directly, via a private repository or in the Project) with your collaborators". That page is Epic's own summary; the full text is binding and I could not read it by script. So these files must not go in a public repository, in this skill folder or in a download. Each person who needs them outside your team should claim them from Fab.

**Where the local copies came from.** The Megascans copies carry no licence file. Each was matched to its Fab listing by the Megascans ID in its folder name. Claim each asset with your own Fab account.

**Unity Asset Store.** Packages such as NatureManufacture "Forest Environment" are under the [Asset Store EULA](https://unity.com/legal/as-terms). Whether it may be used in Unreal is not confirmed, so nothing from it is in the kit.

### NoAI

Some Fab sellers mark a listing "NoAI". The [Fab Terms of Service](https://www.fab.com/terms-of-service) say:

> You may not use Content that is marked as "NoAI" (a) in datasets utilized by Generative AI Programs, (b) in the development of Generative AI Programs, or (c) as inputs to Generative AI Programs.

The page needs a browser to show its text; this quote was read through a search result, not on the page itself. The Fab EULA is reported to say "training inputs" instead, and an Epic employee wrote in October 2026 that the EULA wording prevails and that tools which only arrange existing content fall outside the definition ([forum thread](https://forums.unrealengine.com/t/noai-content-inputs-or-training-inputs/2838630)). They did not answer whether an AI assistant may read NoAI content. Until that is settled the kit is strict:

- Every manifest entry has `source.noai`: `no`, or `not confirmed` when no listing could be matched, with the date in `noai_checked`. The flag is `isAiForbidden` in Fab's public listing data.
- Flagged assets are never rendered, listed or recommended. `build_manifest.py` stops an entry that is flagged.
- Left out for this reason: Brushify Medieval Buildings and Epic's Electric Dreams Env sample.

**Not confirmed:** the four Quarry Cliff meshes use a shared material with detail textures named `WesternDesert_*`. I could not find which product those textures come from, so their licence and NoAI flag are unknown. The meshes and their own textures are confirmed.
