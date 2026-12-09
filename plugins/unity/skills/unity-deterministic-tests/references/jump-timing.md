# Test coyote time and buffered jumps in Unity

Make a PlayMode fixture with a ledge, a predictable drop and the game's real player prefab and jump action.
Coyote time lets the player jump just after leaving the ledge. The input buffer keeps a recent jump press until
landing allows it. Observe which movement ticks receive the press, lose ground, land and commit a jump.

Use the configured grace and buffer windows with the movement clock. For example, a six-tick inclusive grace
window accepts the input six ticks after ungrounding and rejects it seven ticks after. A seven-tick inclusive
buffer accepts a release-before-landing tap received seven ticks before touchdown and expires one received eight
ticks before. Derive both boundaries from the project's rule. If a window is specified in seconds, use the
project's tick conversion and strict or inclusive comparison to select the two cases.

| Case | Expect |
| --- | --- |
| Last allowed coyote press | One jump while airborne |
| First expired coyote press | No jump before landing |
| Last allowed buffered press | One jump when the movement step can consume it on landing |
| First expired buffered press | No jump on landing or the next eligible tick |
| Buffered press already used | One jump total, including after another eligible opportunity before expiry |

1. Give every case a fresh scene or freshly spawned player. Use a fixed movement timestep and establish the
   landing tick in a no-jump control run of the drop. Check that the pre-landing press comes after coyote time
   has expired. Ensure the expired coyote case cannot be mistaken for a valid buffer on a later landing.
2. Prepare a PlayMode test assembly with the Input System test references from the linked Unity guide. Use
   `InputTestFixture` and a virtual `Keyboard` or `Gamepad`. Let the player enable its normal action map, then
   send `Press` and `Release` to the bound control. In a multi-frame `[UnityTest]`, input processing follows the
   player loop. Record the movement tick that consumed the action. Let the fixture restore input state in
   teardown, including when an assertion fails.
3. Wait on a grounded transition or a simulation tick with a bound and a named failure. `Update`,
   `FixedUpdate` and the input update can be different stages. Schedule the event before its intended movement
   step and assert the observed tick. Advance or observe `FixedUpdate` ticks for a physics-driven character.
4. Count committed jumps instead of inferring them from a single velocity sample. Observe the consumed press ID
   if the controller exposes it. Otherwise use a repeatable short second landing while the original input
   would still be valid so a stale press could actually fire.
5. Run the same cases with the old behaviour or fix switched off, then with it enabled. Keep the XML from each
   run and check the named assertions. If you're adding the two mechanics from scratch, the accepted cases
   should fail first and the expired cases should already pass.

```sh
node Tools/gam3/unity_run.mjs test --platform PlayMode --profile blind --filter JumpTiming
```

`JumpTiming` is the name of your project's PlayMode fixture.

[Unity Input System testing](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.17/manual/Testing.html) ·
[Coyote time](https://gamedev-cheatsheet.com/concepts/coyote-time/) ·
[Input buffering](https://gamedev-cheatsheet.com/concepts/input-buffering/)
