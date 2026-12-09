# Hit stop and invincibility frames

Use a small combat test map saved with One File Per Actor. Start with fresh combatants, one attack with a
predictable hit frame and fixed damage, and positions where the mapped attack can connect. Keep the native
player pawn on the project's input path. For a Mass target, spawn its production archetype and identify it
through its handle or game-owned ID. Disable incidental hazards and record the seed, fixed step, and attack
and defence settings with the verdict.

Add read-only observations for hit attempts and results (including the attack ID), accepted damage, health,
hit-stop state, and the simulation tick or time at which an invincibility window becomes active and expires.
Have the fixture press the same input as the player. To make a deliberately mistimed second input reproducible,
schedule it from an observed event and a known simulation step. Let hit detection and damage resolution run as in
play.

## Hit stop

Make the time source for hit-stop expiry explicit. One implementation uses an unscaled presentation clock and
a director that combines a freeze with any active slow motion. Run the timing checks against that director with a
controlled clock. Drive the clock explicitly from the test even when the affected world or animation rate is zero.
In an input-path run, wait for named observations with a deadline in the runner and check the same start and end
effects. Any deployed integration with platform time still needs an in-game input and rendering check.

| Fixture | Named checks |
| --- | --- |
| Map one attack input to a single confirmed hit. | Damage applied once. Hit stop started once. A representative affected pose or simulation counter advances at the specified rate. The unscaled presentation clock still advances. |
| Sample immediately before the expiry and exactly at expiry. | Hit stop active before expiry. At expiry the prior rate returns, or the rate of any other still-active slowdown takes over. |
| Land a second confirm before the first freeze ends. | Expiry follows the chosen overlap policy. With a capped maximum deadline, it extends only as specified and ends by the chain cap. |
| Press one mapped input during the freeze. | The project's buffer policy is applied. If the press can buffer, it is consumed once on the first eligible step. |
| End play, change maps, or cancel the freeze in isolation. | The director releases every rate it owns and clears outstanding effects. |

Example for a director that extends to the later deadline with a chain cap. Start at clock tick 100 for 4 ticks,
send another 6-tick request at 102, and give the chain a 7-tick cap starting at 100. The first expiry is 104. The
new expiry is 107 because of the cap. Check that the rate is still reduced at 106 and restored at 107. Express
boundaries in integer ticks in the fixture, or drive explicit time from the injected clock.

For online games, run a listen server or dedicated server with two clients to check that local presentation
freeze leaves authoritative simulation, replication, and the other client's input responsive. Scope that test to
games that support online play.

## Invincibility frames

Declare the interval the game uses. For `[start, end)`, the first protected contact occurs at `start` and the
first eligible contact occurs at `end`. If the game grants protection after a successful hit, count the original
hit separately. Declare whether hit stop pauses the clock that advances this interval.

| Fixture | Named checks |
| --- | --- |
| Land one hit that grants protection, then a distinct hit from a second attack while protected. | First hit changed health once. Second hit reached damage resolution and was rejected for invincibility. Health, rewards, and damage events stayed unchanged during the second hit. |
| Repeat the same overlap across several ticks inside the window. | Health stayed fixed. Repeated contacts followed the attack's per-target hit policy. A repeating hazard needs an explicit interval for its next eligible hit. |
| Run separate trials with a distinct hit one step before expiry, at expiry, and one step after. | Each trial observed a contact on the intended step. The before-expiry hit was rejected and the two eligible hits dealt damage once each in their own runs. |
| Trigger a dodge or spawn window if the game grants one. | The input or spawn event opened the declared interval. An earlier or later overlap behaved according to its placement. |
| Exercise a window that overlaps hit stop or slow motion. | Protection expired on its declared clock. A fresh attack after expiry could deal damage. |

Use fresh sessions for boundary trials so a successful attack at expiry cannot grant protection in the next
trial. If attacks can contact in the same simulation step, assert the project's tie rule or the allowed result
set. For a contract that allows one damaging hit, assert one accepted damage event and one health delta instead of
depending on overlap iteration order.

## Record red and green

Require a completed `GAM3TEST: SUMMARY` and the named check's verdict in both runs. A switch that disables hit
stop should fail the start check. A switch that bypasses invincibility should fail the protected-contact check
after the fixture confirms that the contact reached damage resolution. Enable the normal policy and run the same
input and assertions again. Keep separate logs with the test name, step or clock values, and observed event IDs.
