# Why code first now

Reported from Epic's Unreal Fest talks in 2026 (secondary sources; Epic's own text was not found, so treat the
details as likely to move): Unreal Engine 6 drops Blueprints and Actors rather than deprecating them slowly,
gameplay moves to Verse on a scene graph of entities and components, and C++ stays for the engine's lower layers.
Early access is planned for the end of 2027. The reports do not name Mass as the replacement.

What follows from that today, on UE 5:

- A Blueprint written now is work with no path forward. C++ at least stays text that tools can read and convert.
- The shape that carries over is **data plus systems**: entities that are data, behaviour that runs over them.
  Mass is that shape in C++ today. Code written as fragments and processors is far closer to an entity-and-
  component world than code written as deep Actor subclasses.
- Nobody can port to an API that is not public. Do not write to guessed UE6 or Verse APIs. Write UE 5 code in the
  shape above and keep the engine-facing layer thin.
