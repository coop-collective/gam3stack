# Run a world live with Omnigei

This skill makes worlds. Omnigei runs them. The compiler decides the land, rivers, roads, town plans, trees and
rocks from a config. Omnigei's rules, written in Rattle, decide what changes while people play: the hour, the
weather, town populations and travellers.

**Omnigei is not public yet.** Its home will be omnigei.com. Until then you need access to its checkout. Everything else in this skill works without it.

The runnable examples live in the Omnigei checkout under `examples/world`, and they point back here for the compiler.
Set these in the Omnigei checkout, with this repository at `GAM3STACK` and the art folder from
[the setup step](../SKILL.md#set-up-the-art-once) at `ART`.

```sh
export OMNIGEI_WORLD_COMPILER="$GAM3STACK/skills/world-compiler"
export OMNIGEI_WORLD_ART="$ART/ready"
export OMNIGEI_WORLD_THREE="$ART/web/node_modules/three"
node examples/world/build.mjs island --play
```

Expect a valley in the browser and `READY http://127.0.0.1:PORT/` in the terminal.

## Keep the split

- Put anything that shapes the land here, as a config or a rule. Put anything that changes during play in the live rules.
- Save only live values, such as a town's population and peak. The compiler rebuilds the rest from the config and seed.
- The live view imports this skill's `viewer/` modules. After changing them, run `examples/world/verify.mjs` in the
  Omnigei checkout.
- Keep downloaded art and built worlds outside both repositories.
