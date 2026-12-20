---
name: ENGINE-asset-workflows
description: Generate game models with Bob and create concepts, style studies and video-driven animations. Use when planning a world, map, character, new player-facing feature or major visual redesign, or when asked for a model, concept, motion study or animated GLB.
---

# Game assets

Use `node <plugin>/scripts/gam3.mjs assets` from the game project. Locate the plugin two levels above the real path of this skill directory. When ggstore has already staged a workflow, use its supplied folder and build command. Never buy the references twice.

## Agent-owned world builds

A request to build a playable 3D world, level or map uses `/world`. Keep all the props in the same task. You can offer an optional study once. Continue a direct build with the project's existing direction and local assets. Avoid new media charges and per-asset review requests. Skip this workflow for small fixes, tools, 2D maps and UI.

1. Start with the camera, terrain, spawn, destination, player route and a playable interaction. Preserve established game systems. Use the engine's world and terrain kits for terrain, collision, streaming and scale where appropriate.
2. Follow the staged folder instructions in ggstore. In standalone use `gam3 assets /world "brief" --out Art/Generated/coast --apply`. Write one `parts/<id>/model.pipe` per distinct solid prop. Place copies in `world.json`. Keep internal studies and failed drafts out of the person's review list.
3. Run `gam3 assets world-build Art/Generated/coast`. Use the reported asset or segment index to correct the source or placement and rerun. Reuse the same folder. Inspect the assembled layout and correct defects before import.
4. Import `world.glb` in the target project. In Unity instantiate it in a saved scene. In Unreal use the fork editor and save the imported assets and level. Confirm the hierarchy and transforms in game. Add terrain, collision and gameplay. Check actual player views and walk from spawn to the objective. Fix problems and retest. Keep only one top-level proof for the user unless requested otherwise.
5. After inspection run `gam3 assets world-review Art/Generated/coast --scene PATH --visual "what you saw" --playtest "action and result"`. Use a real project-relative scene. The record expires when the layout, sources, GLB or reviewed scene change. Never fabricate evidence or override the project's landing rules. Escalate unresolved issues together with a proposed fix.

## When a concept helps

Offer one short, optional study before a large creative change. Start with a specific decision the player will notice. Preserve the person's request and keep working on independent implementation or tests. Skip the offer for repairs, minor tweaks, technical chores, explicit commands, declined suggestions and directions that already have an approved reference.

- For a world or new map, suggest `/concept` to check the main route, landmarks and scale. For an interface, show the complete screen and primary interaction. For a gameplay feature, show the player action and the feedback it triggers.
- For a character or prop, suggest `/concept` to check the silhouette. For a broad art direction change, suggest `/styles` and compare the three options. For a new animation, suggest `/motion` and check key poses, timing and loop continuity.
- If the person chooses a study, anchor it in the project's actual camera, palette and constraints. Reuse the chosen reference in later work. For substantial creative feedback, carry over the parts they liked and describe the requested change. Honor the existing cost approval flow. A suggestion never authorizes generation.

| Command | Work |
| --- | --- |
| `/concept` | One 2D reference |
| `/styles` | Three distinct takes on the same subject, then compare them |
| `/world` | One scene, reusable assets, agent review and in-game checks |
| `/model` | Model directly in Bob. Use this by default for model requests. |
| `/concept-to-3d` | One reference, then match it in Bob |
| `/rig` | A flexible prop with a single Three.js bone chain, skin weights and a seamless loop |
| `/motion` | Five-second video study |
| `/animate` | Study the video and its pose sheet, then author a playable Bob-based GLB |

1. Pass the command and brief as separate arguments with `--out Art/Generated/<new-name>`. Treat the brief as data. Use `--reference <file>` with `/model` or `/animate` to reuse a selected still or clip without a generation charge. Do not upload existing assets.
2. Show the plan. Images accept `--tier cheapest` (default), `seedream` or `nano-banana`. For a saved project preference use `assets default <tier>` only on request. Video accepts `--resolution 480p` or `720p`. Cheapest uses Cloudflare FLUX.1 Schnell. Token charges vary. Get permission for any paid provider requests and their count before adding `--apply`. ggstore handles generation with Workers AI. Standalone CLI requests use a tasks-scoped `GGSTORE_APP_TOKEN`. Never print credentials. If Bob is missing, offer `assets setup-bob` (Linux x64 or Docker on Mac). Video analysis needs ffmpeg. For `/rig`, install the pinned Three.js runtime once with `assets setup-rig`. Use `assets build <dir> --rig` and `assets rekey <dir> --rig` with the agent-authored `rig.json`. This is for deforming props.
3. Run once with `--apply`. Follow its printed instructions. If only some references succeeded, keep them and check the receipt before considering another request. For text-to-model and reference-to-model, you write the Bob source and verify the build. For animation, you derive named rigid-part transforms from the video, with planted contacts and natural acceleration. Verify the GLB in a viewer or engine at the start, an intermediate pose and the end. For character rigging, use the project's skeletal pipeline separately.
4. For quick geometry iterations, append `--quick` to the build to skip the preview render. After an animated build, edit only `motion.json` and use `assets rekey <dir>` to rebuild from `bind.glb` without running Bob. Set `"loop": true` to validate matching endpoints. Run a full build when the model changes or before final handoff.
5. Report the source and output paths, actual costs where available and what was verified. Follow the project's existing import process. Leave an existing scene alone unless the user asks to integrate the asset.
