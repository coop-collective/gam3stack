"""What a stage gets: the pack, the config, the kit, and helpers that keep its actors and assets its own."""
import json
import os
import re
import time

import unreal

LIB = unreal.WorldCompilerEditorLibrary
ACTORS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
ASSETS = unreal.EditorAssetLibrary


def read_json(path):
    """JSON with // comments on their own lines, as in the skill's config files."""
    with open(path, encoding="utf-8") as f:
        return json.loads(re.sub(r"^\s*//.*$", "", f.read(), flags=re.M))


def heartbeat(context, stage, limit, note=""):
    """Tells ue.mjs what is running. It prints this and ends the editor when a stage passes its limit, because a hang here blocks Python as well."""
    path = os.path.join(os.path.dirname(context["report"]), "progress.json")
    with open(path + ".new", "w", encoding="utf-8") as f:
        json.dump({"stage": stage, "since": time.time(), "limit": limit, "note": note}, f)
    os.replace(path + ".new", path)
    unreal.log(f"[world:{stage}] {note or 'started'}, limit {limit} s" if limit else f"[world:{stage}] {note}")


class World:
    """One stage's view of the build. Coordinates are Unreal centimetres; the pack is already converted."""

    def __init__(self, context, name):
        self.context, self.name = context, name
        self.dir = context["packDir"]
        self.pack = context["_pack"]
        self.tag = f"wc.{name}"
        self.folder = f"/Game/World/{name}"
        self.limit, self.started = 300, time.time()

    def progress(self, note):
        """Say what the stage is doing now. The time limit keeps counting from the start of the stage."""
        heartbeat(self.context, self.name, max(5, round(self.limit - (time.time() - self.started))), note)

    # --- inputs ---
    def config(self, name):
        """config/<name>.json, with the same file in the project's Config/World laid over it."""
        base = read_json(os.path.join(self.context["skill"], "config", name + ".json")) if os.path.exists(os.path.join(self.context["skill"], "config", name + ".json")) else {}
        extra = os.path.join(self.context["project"], "Config", "World", name + ".json")
        return merge(base, read_json(extra)) if os.path.exists(extra) else base

    def grid(self, name):
        """File of a mask or ground layer on the pack's own grid, or '' when the pack has none."""
        for folder, names in (("masks", self.pack["masks"]), ("ground", self.pack["layers"])):
            if name in names:
                return os.path.join(self.dir, folder, name + ".r8")
        return ""

    def lines(self, *kinds):
        return [line for line in self.pack["lines"] if line["kind"] in kinds]

    def plots(self, town=None, built=True):
        return [p for p in self.pack["plots"] if (town is None or p["town"] == town) and (p["built"] or not built)]

    def placed(self, *models):
        """Rows of [model, x, y, z, size, yaw, id]."""
        return [p for p in self.pack["placed"] if not models or p[0] in models]

    def area(self):
        """Centre x, y and edge length in cm of the ground to dress: the focus area, or the whole world (config/focus.json)."""
        focus = self.pack.get("focus")
        if self.config("focus")["area"] == "world" or not focus:
            return 0, 0, self.pack["size"]
        return (*focus["at"], focus["size"])

    def pcg_volume(self, label, graph, area=None):
        """A volume over area(), or over (x, y, size), that has run the graph. Returns the number of instances it spawned."""
        x, y, size = area or self.area()
        low, high = self.pack["heightMin"], self.pack["heightMax"]
        volume = self.spawn(unreal.PCGVolume, (x, y, (low + high) / 2), label=label, spatial=False)
        volume.set_actor_scale3d(unreal.Vector(size / 200, size / 200, (high - low) / 200 + 60))
        part = volume.get_component_by_class(unreal.PCGComponent)
        part.set_graph(graph)
        self.progress(f"generating {label}")
        if not LIB.generate_pcg(part, max(10, self.limit - (time.time() - self.started) - 20)):
            self.fail(f"{label} did not finish in time")
        parts = [(c.get_editor_property("static_mesh").get_name(), c.get_instance_count()) for c in volume.get_components_by_class(unreal.InstancedStaticMeshComponent)]
        total = sum(n for _, n in parts)
        if not total:  # a graph can end without an error and without a single mesh
            self.fail(f"{label} spawned nothing")
        self.log(f"{label}: {total} instances: " + ", ".join(f"{name} {n}" for name, n in sorted(parts, key=lambda p: -p[1])))
        return total

    def kit(self, role):
        """Entries of the asset kit for a role, or [] when there is no kit or no such role."""
        return self.context["_kit"].get(role, [])

    def height(self, x, y):
        return LIB.landscape_height(unreal.Vector(x, y, 0))

    # --- outputs ---
    def spawn(self, cls, at=(0, 0, 0), rot=(0, 0, 0), label=None, spatial=None):
        """rot is (roll, pitch, yaw). The actor carries this stage's tag, so the next run of the stage replaces it."""
        actor = ACTORS.spawn_actor_from_class(cls, unreal.Vector(*at), unreal.Rotator(*rot))
        return self.own(actor, label, spatial)

    def own(self, actor, label=None, spatial=None):
        actor.set_editor_property("tags", list(actor.get_editor_property("tags")) + [self.tag])
        actor.set_folder_path(f"World/{self.name}")
        if label:
            actor.set_actor_label(label)
        if spatial is not None:
            try:
                actor.set_editor_property("is_spatially_loaded", spatial)
            except Exception as error:  # some classes fix this themselves
                self.log(f"{label}: is_spatially_loaded stays as it is ({error})")
        return actor

    def clear(self):
        """Remove what an earlier run of this stage put in the level."""
        old = [a for a in ACTORS.get_all_level_actors() if self.tag in [str(t) for t in a.get_editor_property("tags")]]
        if old:
            ACTORS.destroy_actors(old)
        return len(old)

    def log(self, text):
        unreal.log(f"[world:{self.name}] {text}")

    def fail(self, text):
        raise RuntimeError(f"{self.name}: {text}")


def merge(a, b):
    if not isinstance(a, dict) or not isinstance(b, dict):
        return b
    return {**a, **{k: merge(a[k], v) if k in a else v for k, v in b.items()}}


class Timer:
    def __init__(self):
        self.at = time.time()

    def lap(self):
        now = time.time(); took = now - self.at; self.at = now
        return round(took, 1)
