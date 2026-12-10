# world-labels

`UGam3WorldLabelComponent` puts a text label in the 3D scene. Attach it to an existing native player pawn
or singleton scene object. The game's interaction system can show a prompt while the player focuses on a
door, pickup, or other target. The label stays
parallel to the camera's view plane. It can grow and shrink to keep roughly the same projected size as the camera
zooms and moves. The anchor follows its parent while the label supplies its own rotation and scale.

## Setup

1. Install into a C++ module with `Core`, `CoreUObject`, and `Engine`, and build its Editor target.
2. Create the label in the existing native owner's constructor, after creating its root. For a character with a
   capsule root, this offset is measured from the capsule's centre. Adjust it for the actor's actual height.
   If the owner is placed in a level, save the level with One File Per Actor.

   ```cpp
   #include "Gam3WorldLabels/Gam3WorldLabelComponent.h"

   Nameplate = CreateDefaultSubobject<UGam3WorldLabelComponent>(TEXT("Nameplate"));
   Nameplate->SetupAttachment(GetRootComponent());
   Nameplate->SetRelativeLocation(FVector(0.0, 0.0, 120.0));
   Nameplate->SetText(NSLOCTEXT("Prompts", "LocalPlayerName", "Player"));
   ```

3. For a prompt, initialize its visibility to false. On focus gain, supply the localized prompt and the binding
   for the active input device, then call `SetVisibility(true)`. On focus loss, call `SetVisibility(false)`.
   The game owns focus, per-player interaction rules, and input binding changes. The label owns its in-game
   culling flag. Set its text only when the displayed value changes.

| Setting | Effect |
| --- | --- |
| `TargetPixelHeight` | Sets the tallest glyph's nominal viewport height. Actual visible glyph height depends on the font and characters. Zero keeps the configured `WorldSize`. |
| `MinSizeMultiplier`, `MaxSizeMultiplier` | Limit the world scale compensation at near and far distances. Adjust the bounds together with `WorldSize` and `MaxViewDistance`. |
| `MaxViewDistance` | Culls by distance in centimetres from the view to the attachment point. Zero gives unlimited range. |
| `bCheckLineOfSight` | Adds one simple Visibility-channel query to the anchor each visible tick. The query ignores the labeled actor and the viewing pawn. Normal text rendering also uses depth with the default material. |

## Check in the project

- Label one standing actor and one moving actor. Orbit and roll the camera, then rotate and scale the moving
  actor. Confirm that the text reads upright relative to the view and stays above its anchor.
- Zoom, change viewport size, and walk towards and away from a label. Check projected size before the size
  bounds are reached, then cross the range boundary and turn the camera away and back.
- Enable line of sight and place a Visibility-blocking object between the camera and the anchor. Confirm the
  whole label hides even if part of the text extends past the object. Open the line of sight and check it returns.
- Trigger and dismiss an interaction prompt through the project's own focus and input path. Switch input devices
  or rebind the interaction key and check the new binding appears.

## Limits

The component uses the first local viewport and shares its world geometry with all views. Use it with one local
view per client. Split screen, stereo and scene-capture billboarding need per-view presentation. Labels can overlap,
and the range threshold is a hard cutoff. Each visible label performs its own late component tick and view query.
For Mass entities, read the relevant transforms and label data from fragments after simulation. Project the
selected anchors in a shared C++ HUD or Slate layer. Track a single focus prompt there and bound the number
of visible nameplates. The actor-mounted component is for the few existing native world objects.

The component follows the anchor, local camera and distance-culling pattern used by Dityme's HUD nameplates.
Unreal's [text component](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/Components/UTextRenderComponent)
provides the in-world font and material.
