# Get the kit from Fab

For anyone, person or agent, who wants the same assets under their own account. Every listing here was checked on 2026-12-22: it was open on Fab, the price is as shown then, and it was not marked NoAI. Prices and flags can change, so look again before you claim.

**Not tested:** the download itself, because it needs a person's account. The setup script was written for what the Fab plugin's source code and local copies show. See "What was tested" at the end.

## 1. Minimal set

For the look of Epic's Electric Dreams demo: stacked cliffs, full ground cover, dense trees. All free, all under the Fab Standard License.

First, Megaplants. They are Quixel's newest plants: Nanite, with skeletal meshes for wind, and a graph to grow variations.

| Order | Listing | Unreal versions listed | Contents listed |
|---|---|---|---|
| 1 | [Megaplants: Norway Spruce](https://www.fab.com/listings/f87364c9-10a2-4834-8566-a0291c717758) | 5.8 | 40 meshes |
| 2 | [Megaplants: Bracken Fern](https://www.fab.com/listings/4d60e635-7a49-4f19-818c-d018046be39f) | 5.8 | 19 meshes |
| 3 | [Megaplants: Baltic Pine](https://www.fab.com/listings/a2b04e81-5075-479f-a9d2-4940022f330a) | 5.7, 5.8 | 20 meshes |
| 4 | [Megaplants: Common Heather](https://www.fab.com/listings/5d88b60a-524c-4774-a9d7-7e1cd4510be6) | 5.8 | 33 meshes |

I know these four from their listings only. None lists 5.9 yet, so the Fab window may not offer them for a 5.9 project. If so, add them to a 5.8 project and use **Asset Actions > Migrate**. Fab does not show the download size without signing in. For scale, our local copy of the Japanese Medlar Megaplant is 432 MB.

Then the Megascans. In the Fab window you choose only the quality; the format matters when you download from the website.

| For | Listing | Format | Quality |
|---|---|---|---|
| Grass | [Rough Meadow Grass](https://www.fab.com/listings/82b4a272-5e9a-4113-a393-e513772da73f), [Cock's-foot Grass](https://www.fab.com/listings/237bfa58-1039-4835-8970-be9505d47e07) | FBX | High |
| Pale layered cliffs | [Quarry Cliff](https://www.fab.com/listings/c88f7f3b-bb08-4e38-8ee5-67e120e99ae1), [Quarry Cliff](https://www.fab.com/listings/97662b16-c6f6-48c9-9cbc-25b1ccf7b7f6) | FBX | High |
| Dark jagged cliffs | [Huge Nordic Coastal Cliff](https://www.fab.com/listings/b8f36286-30a9-4ed9-a770-bf27023505c1) | FBX | High |
| Boulders for the pale cliffs | [Beach Boulder](https://www.fab.com/listings/57150ce5-9e47-4aad-a996-a3ef8ee3271f), [Beach Boulder](https://www.fab.com/listings/8b2ec333-f6a8-43aa-ba52-03f1e05139b3) | FBX | High |
| Ferns, ivy, low shrubs | [Lady Fern](https://www.fab.com/listings/3eead001-af7f-4b65-afcc-89c368f089bc), [English Ivy](https://www.fab.com/listings/3b14e8ce-d4fe-4efa-af61-16335108b36f), [Bilberry](https://www.fab.com/listings/0fe0b0f0-c39a-4162-808a-4aafea7a1d7b) | FBX | High |
| Broadleaf trees | [European Hornbeam](https://www.fab.com/listings/c6f917b6-ffcb-4b86-9d9f-5274ba7f6a8e) | Unreal | one download |
| Pebble ground | [Gravel Ground](https://www.fab.com/listings/c19d425f-4957-4238-b1d7-34c984e9867f) | glTF | High |

Do not mix pale and dark cliffs in one rock face. `rock_set` in the manifest says which pieces match.

**Electric Dreams itself is not recommended.** Epic's free sample, "Electric Dreams Env", was marked NoAI on Fab on 2026-12-22, so this kit does not use it.

Grass, forest floor, sand and lichen rock come from Poly Haven without an account:

```
python3 scripts/fetch_cc0.py DOWNLOAD_DIR
```

## 2. Steps for the person

1. Open Unreal 5.9 and your project. Under Edit > Plugins, turn on **Fab**. For Megaplants also turn on **Procedural Vegetation Editor**; Quixel's listing asks for this before you import. Restart.
2. Open the Fab window and sign in with your Epic account. An agent must not do this for you.
3. Open each listing above and choose the **Personal** or **Professional** licence, whichever fits you, then add it to your library. Read and accept Fab's terms yourself.
4. Choose **Add to Project**. For Megascans pick the quality in the table. The plugin's default is Medium.
5. A *complete project*, such as the village sample, cannot be added to an existing project. Create it from the Epic Games Launcher or the Fab window, open it, then right-click the folders you want and choose **Asset Actions > Migrate** into your project.
6. Save all.

## 3. Then run the setup script

In the editor's command line, set to Python:

```
py "/path/to/kit/scripts/setup_kit.py" --dry-run
py "/path/to/kit/scripts/setup_kit.py" --cc0 "/path/to/DOWNLOAD_DIR"
```

It finds what you downloaded, connects textures that arrived unconnected, sets Nanite, scale and collision, and prints a Fab link for everything missing. It writes `kit-manifest.json` in your project with the paths that really exist. A partial set is fine. Run it again after each download.

## If the path differs from ours

It usually will. Our local copies are in `/Game/MS/...`. The Fab plugin puts Megascans in `/Game/Fab/Megascans/<3D, Plants, Surfaces or Decals>/<Name>_<ID>/<Raw, High, Medium or Low>/`, and other FBX or glTF listings in `/Game/Fab/<listing id>/`. You do not need to move anything: the script matches by our path, then by the Megascans ID in the folder name, then by the listing ID. If you moved or renamed a folder so that none of these is left, move it to the path in the table, then run the script again.

## Can an agent add claimed assets by script?

Partly. Unreal 5.9 ships an experimental plugin, FabToolset (`Engine/Plugins/Fab/Source/FabToolset`), for its built-in MCP server. From its source code:

- `search_fab_listings` and `get_fab_listing_details` find listings.
- `search_fab_my_library` lists what the signed-in person has.
- `install_fab_listing` adds a listing to the open project. If there are several qualities it answers with a choice.
- A person must sign in and accept the terms first. Items that are free for a limited time must be claimed by the person. Complete projects cannot be installed this way.

I read the code and did not run it, because running it uses a signed-in account. Whether it can be called from Python directly is not confirmed.

## 4. Full set

These are the assets in `manifest.json` that come from Fab. The last column says whether I have judged it in a lit render.

| Role | Listing | Megascans ID | Price | Format | Our path | Seen in a render |
|---|---|---|---|---|---|---|
| cliff_large | [Quarry Cliff](https://www.fab.com/listings/c88f7f3b-bb08-4e38-8ee5-67e120e99ae1) | ubjuddqda | free (Personal and Professional) | fbx | `/Game/MS/3D/Quarry_Cliff_ubjuddqda/Smart` | yes |
| cliff_large | [Quarry Cliff](https://www.fab.com/listings/97662b16-c6f6-48c9-9cbc-25b1ccf7b7f6) | ubhubhyda | free (Personal and Professional) | fbx | `/Game/MS/3D/Quarry_Cliff_ubhubhyda/Smart` | yes |
| cliff_large | [Huge Nordic Coastal Cliff](https://www.fab.com/listings/b8f36286-30a9-4ed9-a770-bf27023505c1) | venrdcgga | free (Personal and Professional) | fbx | `/Game/MS/3D/Huge_Nordic_Coastal_Cliff_venrdcgga` | yes |
| cliff_large | [Quarry Cliff](https://www.fab.com/listings/c47f6376-20c4-4631-a6d6-82f626652691) | ubhvccfda | free (Personal and Professional) | fbx | `/Game/MS/3D/Quarry_Cliff_ubhvccfda/Smart` | yes |
| cliff_medium | [Cracked Nordic Beach Cliff](https://www.fab.com/listings/c524bf16-444e-4ac2-963b-05faf2c32f9e) | ulypfbkqa | free (Personal and Professional) | fbx | `/Game/MS/3D/Cracked_Nordic_Beach_Cliff_ulypfbkqa` | yes |
| boulder | [Beach Boulder](https://www.fab.com/listings/68f9ba85-e186-4f62-a6f6-153ae6100c2a) | uisjbbis | free (Personal and Professional) | fbx | `/Game/MS/3D/Beach_Boulder_uisjbbis` | yes |
| boulder | [Beach Boulder](https://www.fab.com/listings/57150ce5-9e47-4aad-a996-a3ef8ee3271f) | ukopeess | free (Personal and Professional) | fbx | `/Game/MS/3D/Beach_Boulder_ukopeess` | yes |
| boulder | [Beach Boulder](https://www.fab.com/listings/8b2ec333-f6a8-43aa-ba52-03f1e05139b3) | ukopeijs | free (Personal and Professional) | fbx | `/Game/MS/3D/Beach_Boulder_ukopeijs` | yes |
| boulder | [Beach Rock](https://www.fab.com/listings/52551f6b-5221-4106-9315-9afacb26dbb9) | wenobjws | free (Personal and Professional) | fbx | `/Game/MS/3D/Beach_Rock_wenobjws` | yes |
| rock_small | [Nordic Beach Rock](https://www.fab.com/listings/1fe912e9-c04b-47cf-9dca-4562febf3a2c) | uknnfet | free (Personal and Professional) | fbx | `/Game/MS/3D/Nordic_Beach_Rock_uknnfet` | yes |
| rock_small | [Nordic Beach Rock](https://www.fab.com/listings/9e45e1f5-0df9-433c-8fc7-ccd03041074a) | vgjicivmw | free (Personal and Professional) | fbx | `/Game/MS/3D/Nordic_Beach_Rock_vgjicivmw` | yes |
| rock_small | [Nordic Beach Rock](https://www.fab.com/listings/2a43ca10-7196-4a33-8508-514e395ae343) | vgjjbfvmw | free (Personal and Professional) | fbx | `/Game/MS/3D/Nordic_Beach_Rock_vgjjbfvmw` | yes |
| fern | [Lady Fern](https://www.fab.com/listings/3eead001-af7f-4b65-afcc-89c368f089bc) | wdvlditia | free (Personal and Professional) | fbx | `/Game/Fab/Lady_Fern` | some |
| fern | [Common Fern](https://www.fab.com/listings/082e031b-c83b-47d6-b099-fcacc7792878) | rhDso | free (Personal and Professional) | fbx | `/Game/Fab/Common_Fern` | not yet |
| ground_cover | [Bilberry](https://www.fab.com/listings/0fe0b0f0-c39a-4162-808a-4aafea7a1d7b) | wmqlahuqx | free (Personal and Professional) | fbx | `/Game/Fab/Bilberry` | not yet |
| ground_cover | [Weeds](https://www.fab.com/listings/d90d5d15-aaf6-4468-aa4d-df0e187ee68f) | qmCkL | free (Personal and Professional) | fbx | `/Game/Fab/Weeds` | yes |
| ivy | [English Ivy](https://www.fab.com/listings/3b14e8ce-d4fe-4efa-af61-16335108b36f) | rkEit | free (Personal and Professional) | fbx | `/Game/Fab/English_Ivy` | not yet |
| shrub | [Dead Shrubs](https://www.fab.com/listings/d8fbec55-5d03-41ba-bce3-1c7ee42512a4) | vdknafgha | free (Personal and Professional) | fbx | `/Game/Fab/Dead_Shrubs` | not yet |
| tree_broadleaf, sapling | [European Hornbeam](https://www.fab.com/listings/c6f917b6-ffcb-4b86-9d9f-5274ba7f6a8e) | /Game/EuropeanHornbeam/ | free (Personal, Professional) | unreal-engine | `/Game/EuropeanHornbeam/Geometry/PivotPainter` | not yet |
| tree_broadleaf | [Megaplants: Japanese Medlar](https://www.fab.com/listings/cda29265-b74d-4210-82e0-b5e9ed28809d) | /Game/Megaplant_Library/Tree_Japanese_Medlar/ | free (Personal, Professional) | unreal-engine | `/Game/Megaplant_Library/Tree_Japanese_Medlar/Tree_Japanese_Medlar_01` | not yet |
| ground_rock | [Beach Cliff](https://www.fab.com/listings/cda0efb9-0659-49fb-905e-812e51085c86) | xdhicfv | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Beach_Cliff_xdhicfv` | yes |
| ground_pebble | [Gravel Ground](https://www.fab.com/listings/c19d425f-4957-4238-b1d7-34c984e9867f) | vi0maebg | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Gravel_Ground_vi0maebg` | yes |
| ground_pebble | [Rocky Soil Ground](https://www.fab.com/listings/88799a6d-17b6-4f49-a5a6-2b7d5454045f) | vb2qdgwew | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Rocky_Soil_Ground_vb2qdgwew` | yes |
| ground_soil | [Soil Ground](https://www.fab.com/listings/1e20f0ed-b2ce-46db-8aaa-54d10f56e975) | xdhhdhl | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Soil_Ground_xdhhdhl` | yes |
| ground_mud | [Canyon Sandy Mud](https://www.fab.com/listings/29c6056c-e5b6-4722-9c90-3b0333b7e857) | wdunfjf | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Dry_Sandy_Mud_wdunfjf` | yes |
| ground_cobble | [Roman Stone Floor](https://www.fab.com/listings/7beab933-dd26-47f0-8e39-2795a9ab3551) | thsjdfxq | free (Personal and Professional) | gltf | `/Game/MS/Surfaces/Roman_Stone_Floor_thsjdfxq` | yes |

These fill the gaps. **I have only read their listings.**

| Role | Listing | Publisher | Price | Why |
|---|---|---|---|---|
| tree_conifer | [Megaplants: Norway Spruce](https://www.fab.com/listings/f87364c9-10a2-4834-8566-a0291c717758) | Quixel Megaplants | free (Personal, Professional) | spruce in several ages; the listing says 40 skeletal meshes, Nanite, wind |
| tree_conifer | [Megaplants: Baltic Pine](https://www.fab.com/listings/a2b04e81-5075-479f-a9d2-4940022f330a) | Quixel Megaplants | free (Personal, Professional) | tall coastal pine |
| tree_conifer | [Megaplants: Nordmann Fir (Holiday Edition)](https://www.fab.com/listings/6fa638b3-ebe7-4ebb-b560-07c6d73138c7) | Quixel Megaplants | free (Personal, Professional) | dense fir |
| tree_conifer | [Megaplants: Dead Pine](https://www.fab.com/listings/bc9e4e89-fcf4-4be6-b0f0-8b37395a72de) | Quixel Megaplants | free (Personal, Professional) | standing dead pine |
| tree_broadleaf | [Megaplants: English Oak](https://www.fab.com/listings/83642c38-7661-4df1-8629-0422e1898d26) | Quixel Megaplants | free (Personal, Professional) | oak |
| tree_broadleaf | [Megaplants: Silver Birch](https://www.fab.com/listings/94262633-61ed-4f4b-993e-dbc24af3e6ba) | Quixel Megaplants | free (Personal, Professional) | birch |
| tree_broadleaf | [Megaplants: European Beech](https://www.fab.com/listings/cefe5722-9c31-4aa2-9ee2-e5426610d5e6) | Quixel Megaplants | free (Personal, Professional) | beech |
| sapling | [Megaplants: Baltic Pine Saplings](https://www.fab.com/listings/ae732b47-14db-422e-b11d-c93537cb5165) | Quixel Megaplants | free (Personal, Professional) | young pines |
| sapling | [Megaplants: European Beech Saplings](https://www.fab.com/listings/6867d008-fc3a-404e-9e53-087eccdcd722) | Quixel Megaplants | free (Personal, Professional) | young beech |
| sapling | [Megaplants: Rowan Saplings](https://www.fab.com/listings/af446386-b634-4879-9323-365ea8ba7272) | Quixel Megaplants | free (Personal, Professional) | young rowan |
| grass | [Cock's-foot Grass](https://www.fab.com/listings/237bfa58-1039-4835-8970-be9505d47e07) | Quixel Megascans | free (Personal, Professional) | tall tufts |
| grass | [Marram Grass](https://www.fab.com/listings/963ec97c-0674-422f-b003-a9b4f30c6319) | Quixel Megascans | free (Personal, Professional) | dune and coast grass |
| grass | [Rough Meadow Grass](https://www.fab.com/listings/82b4a272-5e9a-4113-a393-e513772da73f) | Quixel Megascans | free (Personal, Professional) | rough meadow |
| fern | [Megaplants: Bracken Fern](https://www.fab.com/listings/4d60e635-7a49-4f19-818c-d018046be39f) | Quixel Megaplants | free (Personal, Professional) | bracken, 19 skeletal meshes, Nanite |
| flower | [Megaplants: Common Dandelion](https://www.fab.com/listings/720ef8df-a878-4675-a4ab-abc63dcdd5b2) | Quixel Megaplants | free (Personal, Professional) | dandelion |
| flower | [Megaplants: Wood Anemone](https://www.fab.com/listings/636348cc-22c5-49ea-b93c-ff60af8384c7) | Quixel Megaplants | free (Personal, Professional) | wood anemone |
| ground_cover | [Megaplants: Common Heather](https://www.fab.com/listings/5d88b60a-524c-4774-a9d7-7e1cd4510be6) | Quixel Megaplants | free (Personal, Professional) | heather for moor and coast |
| ground_cover | [Megaplants: Lingonberry](https://www.fab.com/listings/9c7557e5-2104-424e-902c-fccd9adbeb59) | Quixel Megaplants | free (Personal, Professional) | lingonberry |
| ground_cover | [Megaplants: Stinging Nettle](https://www.fab.com/listings/7b5e8db0-e9fa-499b-a16f-3bb3e130e92e) | Quixel Megaplants | free (Personal, Professional) | stinging nettle |
| shrub | [Megaplants: Common Hazel](https://www.fab.com/listings/27ded0d2-8bb2-4e44-a795-3a35725af218) | Quixel Megaplants | free (Personal, Professional) | hazel |
| shrub | [Megaplants: Elder](https://www.fab.com/listings/fe7a58b3-19fe-4249-b496-2214b32650b3) | Quixel Megaplants | free (Personal, Professional) | elder |
| shrub | [Megaplants: Utah Juniper](https://www.fab.com/listings/a61404da-1613-47ec-b76f-ad1a9bf0e202) | Quixel Megaplants | free (Personal, Professional) | juniper |
| house | [Medieval Village](https://www.fab.com/listings/15337624-a56a-48db-9157-3fbdfbec1cb0) | Anatolii Umanets | Personal SGD 52.01, Professional SGD 260.13 before tax | complete timber and stone houses in its pictures; 367 meshes; lists Unreal 5.5 to 5.8, not 5.9 |
| house | [Medieval Village Megascans Sample](https://www.fab.com/listings/2e11a225-a6ea-4781-a3e1-fe975b461894) | Quixel Megascans | free (Personal, Professional) | complete project for 5.3 to 5.9; pictures show fences, a well, forest and a burning hut, not intact houses |

Fab's own summary of its licence says you may "Use the assets with any compatible tools (usage is not limited to Unreal Engine)". The full text is binding and I could not read it by script. Megaplants that offer only the Unreal format are of little use elsewhere; some also offer USD.

"Before tax" prices were shown to a visitor in Singapore.

## What was tested

| Step | State |
|---|---|
| Every link in this file and its NoAI flag | Checked against Fab on 2026-12-22 |
| Finding downloads by Megascans ID, listing ID or import path; choosing the best quality; reporting missing items | Tested outside Unreal with made-up folder lists |
| The setup script inside Unreal, on a new project, with a full and a partial set | **Not run yet** |
| Signing in, claiming and downloading from Fab | **Not tested**, needs a person's account |
