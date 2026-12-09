# camera-motion

`AGam3FollowCamera` is a perspective camera for one target. The target can move within a rectangular dead zone. Crossing an edge pans the camera by the excess, eased over time. The kit is suited to a fixed-heading side view or a three-quarter view with a heading driven from game code.

## Setup

1. Install into a C++ game module with `Core`, `CoreUObject`, and `Engine`, then build its Editor target.
2. Place the native **Gam3 Follow Camera** in an OFPA level. Assign its **Follow Target** to the level's player pawn or a singleton scene anchor, then set **Auto Activate for Player** to the intended local player.
3. For a pawn spawned at runtime, use the camera from the owning client after possession. For example, in code that already has `Camera`, `Pawn`, and `PlayerController`:

   ```cpp
   #include "Gam3CameraMotion/Gam3FollowCamera.h"
   #include "GameFramework/PlayerController.h"

   // In your possession or camera setup code:
   Camera->SetFollowTarget(Pawn);
   PlayerController->SetViewTarget(Camera);
   ```

   Set **Viewport Player Index** on manually activated cameras. Use a separate camera for each player in a split-screen layout.
   For a camera that follows a Mass entity, read that entity's transform into a player-owned camera adapter.
   Keep the Mass entity in fragments and use the one local camera to consume its anchor.

## Tuning

| Setting | Effect |
| --- | --- |
| `Distance`, `Pitch`, `Yaw`, `VerticalFov` | Set distance in centimetres and angles in degrees. Pitch and yaw can change during play. Yaw takes the shortest arc. |
| `TargetOffset` | Choose the anchor relative to the target origin in world coordinates. |
| `ScreenCenter`, `DeadZone` | Set the anchor's preferred screen position and the full-width and full-height fractions of the zone. Positive centre coordinates point right and up. The edges of the viewport are −1 and +1. A zero-size zone follows the preferred position directly. |
| `PositionHalfLife`, `RotationHalfLife` | Seconds to close half the remaining gap to a fixed destination. Zero applies the full correction on that update. |
| `LookAheadSeconds`, `LookAheadHalfLife`, `MaxLookAheadDistance` | Use recent target movement to lead in the screen plane. Start with 0.15 seconds, then cap the distance so the target has room at the narrowest aspect. Zero look-ahead time disables prediction. |
| `TeleportDistance` | Snap on target displacement at or above this distance between samples. Zero disables automatic detection. |

The late follow update uses the local player's viewport dimensions, including its split-screen allocation, to measure the dead zone. Vertical FOV stays fixed, so width changes with the aspect. Without a usable viewport size the kit uses 16:9. Keep the built-in camera component aligned with the actor so its view matches the framing calculation.

Call `ResetFollow()` after teleporting the target, even for short transfers within the auto-snap threshold. The camera moves immediately to the preferred screen position and clears prior velocity and shake. The same reset runs when switching targets. Clearing or losing the target holds the last base pose.

For an impact, call `Camera->PlayShake(0.7f, 0.25f, EventSeed)`. Strength is clamped to 1. The location and angle amplitudes give the maximum centimetres and degrees at full strength. A pulse starts and ends at zero and runs in game time. Requests received during a pulse are ignored. Using the same seed and elapsed time reproduces the shake offset. The offset is applied after framing so it cannot feed back into later motion.

## Check in the project

- Move the target within the rectangle, then across each edge. At rest outside the zone, the target settles at the nearest edge. Change the viewport from landscape to portrait and repeat with the same settings.
- Change yaw from 179° to −179° during play. The camera should rotate 2° in the positive direction.
- Compare motion at 30 and 120 fps using the same target motion sampled in game time. The damping is frame-rate independent for a fixed destination. A moving target and the live dead-zone boundary are sampled once per frame.
- Teleport the target and call `ResetFollow()`. Check the first view after the transfer, then play one shake and confirm the stable pose returns after its duration.

## Limits

The camera fits one anchor point. Add collision, occlusion handling, group framing, or orthographic projection in your game if needed. The base view owns the projection and assumes a symmetric perspective frustum. Camera-manager projection changes, stereo views, custom viewport overrides, and live view blends can shift the visible frame.

The portable C++ checks run against the installed math header with `node --test test/camera-motion.test.mjs` from the gam3stack repository. The source compiles independently of Unreal for that check. Play in Editor and packaged rendering have not been verified.
