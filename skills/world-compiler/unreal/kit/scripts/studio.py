"""Photograph assets in a daylight studio, off screen. Args: jobs.json out_dir

A job is {"id": str, "mesh": "/Game/...", "views": ["far","near","front","back","left","right"], "count": n, "material": path,
"sun_yaw": deg, "sun_pitch": deg, "wind": bool}. "mesh" may be a static mesh, a skeletal mesh or a blueprint. With "surface" instead of "mesh" the
material is shown on a 12 m plane ("tile_m" sets its size of one repeat). A 1.8 m mannequin stands beside each subject.
"""
import json, math, os, sys, time, traceback, unreal

JOBS, OUT = [], ""
RES = (1600, 900)
actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
V, R = unreal.Vector, unreal.Rotator
cmd = lambda c: unreal.SystemLibrary.execute_console_command(world(), c)
world = lambda: unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()


def spawn(cls, loc=V(0, 0, 0), rot=None):
    return actors.spawn_actor_from_class(cls, loc, rot or R(0, 0, 0))


def rot(pitch, yaw):
    r = R(); r.pitch, r.yaw, r.roll = pitch, yaw, 0; return r


class Studio:
    def __init__(self):
        for a in actors.get_all_level_actors(): actors.destroy_actor(a)
        self.sun = spawn(unreal.DirectionalLight, rot=rot(-42, -60))
        c = self.sun.get_component_by_class(unreal.DirectionalLightComponent)
        c.set_mobility(unreal.ComponentMobility.MOVABLE); c.set_intensity(90000); c.set_editor_property("atmosphere_sun_light", True)
        spawn(unreal.SkyAtmosphere)
        sky = spawn(unreal.SkyLight).get_component_by_class(unreal.SkyLightComponent)
        sky.set_mobility(unreal.ComponentMobility.MOVABLE); sky.set_editor_property("real_time_capture", True)
        self.floor = spawn(unreal.StaticMeshActor)
        self.floor.static_mesh_component.set_mobility(unreal.ComponentMobility.MOVABLE)
        self.floor.static_mesh_component.set_static_mesh(unreal.load_asset("/Engine/BasicShapes/Plane"))
        self.floor.set_actor_scale3d(V(600, 600, 1))
        grey = unreal.MaterialLibrary.create_dynamic_material_instance(world(), unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial"))
        grey.set_vector_parameter_value("Color", unreal.LinearColor(0.13, 0.13, 0.12, 1)); self.floor.static_mesh_component.set_material(0, grey)
        self.man = spawn(unreal.StaticMeshActor)
        self.man.static_mesh_component.set_mobility(unreal.ComponentMobility.MOVABLE)
        self.man.static_mesh_component.set_static_mesh(unreal.load_asset("/ProceduralVegetationEditor/Mannequin/Viewport_Mannequin"))
        self.cam = spawn(unreal.SceneCapture2D)
        cc = self.cc = self.cam.capture_component2d
        self.rt = unreal.RenderingLibrary.create_render_target2d(world(), RES[0], RES[1], unreal.TextureRenderTargetFormat.RTF_RGBA8_SRGB)
        cc.texture_target = self.rt
        cc.capture_source = unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR
        cc.set_editor_property("always_persist_rendering_state", True)
        cc.set_editor_property("capture_every_frame", False); cc.set_editor_property("capture_on_movement", False)
        cc.fov_angle = 45
        pp = cc.get_editor_property("post_process_settings")
        for k, v in {"auto_exposure_min_brightness": 13.4, "auto_exposure_max_brightness": 13.4, "auto_exposure_bias": -1.0,
                     "motion_blur_amount": 0.0, "dynamic_global_illumination_method": unreal.DynamicGlobalIlluminationMethod.LUMEN,
                     "reflection_method": unreal.ReflectionMethod.LUMEN}.items():
            pp.set_editor_property("override_" + k, True); pp.set_editor_property(k, v)
        cc.set_editor_property("post_process_settings", pp); cc.post_process_blend_weight = 1.0
        self.subject = []

    def clear(self):
        for a in self.subject: actors.destroy_actor(a)
        self.subject = []

    def place(self, job):
        self.clear()
        self.sun.set_actor_rotation(rot(job.get("sun_pitch", -42), job.get("sun_yaw", -60)), False)
        if "surface" in job:
            a = spawn(unreal.StaticMeshActor); c = a.static_mesh_component
            c.set_mobility(unreal.ComponentMobility.MOVABLE); c.set_static_mesh(unreal.load_asset("/Engine/BasicShapes/Plane"))
            t = job.get("tile_m", 3); m = unreal.load_asset(job["surface"]); assert m, job["surface"]
            for i in range(4):
                for j in range(4):
                    if i or j:
                        b = spawn(unreal.StaticMeshActor); b.static_mesh_component.set_mobility(unreal.ComponentMobility.MOVABLE)
                        b.static_mesh_component.set_static_mesh(unreal.load_asset("/Engine/BasicShapes/Plane")); self.subject.append(b)
                    else: b = a; self.subject.append(a)
                    b.set_actor_location(V((i - 1.5) * t * 100, (j - 1.5) * t * 100, 1), False, False)
                    b.set_actor_scale3d(V(t, t, 1)); b.static_mesh_component.set_material(0, m)
            self.lo, self.hi = V(-t * 200, -t * 200, 0), V(t * 200, t * 200, 10)
            self.man.set_actor_location(V(-t * 60, t * 40, 0), False, False)
            return
        asset = unreal.load_asset(job["mesh"]); assert asset, "cannot load " + job["mesh"]
        n = job.get("count", 1); lo = V(1e9, 1e9, 1e9); hi = V(-1e9, -1e9, -1e9)
        for i in range(n):
            if isinstance(asset, unreal.StaticMesh):
                a = spawn(unreal.StaticMeshActor); c = a.static_mesh_component
                c.set_mobility(unreal.ComponentMobility.MOVABLE); c.set_static_mesh(asset)
            else:
                a = actors.spawn_actor_from_object(asset, V(0, 0, 0))
            assert a, "cannot spawn"
            if n > 1:
                r = (i * 0.6180339) % 1; k = job.get("spacing_cm", 60) * math.sqrt(i); th = i * 2.39996
                a.set_actor_location_and_rotation(V(k * math.cos(th), k * math.sin(th), 0), rot(0, r * 360), False, False)
            if job.get("material"):
                for mc in a.get_components_by_class(unreal.MeshComponent):
                    for s in range(mc.get_num_materials()): mc.set_material(s, unreal.load_asset(job["material"]))
            o, e = a.get_actor_bounds(False); self.subject.append(a)
            lo = V(min(lo.x, o.x - e.x), min(lo.y, o.y - e.y), min(lo.z, o.z - e.z)); hi = V(max(hi.x, o.x + e.x), max(hi.y, o.y + e.y), max(hi.z, o.z + e.z))
        # stand the subject on the floor without moving its pivot sideways
        dz = -lo.z if job.get("ground", True) else 0
        for a in self.subject: a.add_actor_world_offset(V(0, 0, dz), False, False)
        lo.z += dz; hi.z += dz; self.lo, self.hi = lo, hi
        # beside the subject, on the right-hand side of the 3/4 view
        a = math.radians(305 + job.get("yaw", 0)); ex, ey = (hi.x - lo.x) / 2, (hi.y - lo.y) / 2
        k = min(abs(ex / math.cos(a)), abs(ey / math.sin(a))) + 70
        self.man.set_actor_location(V((lo.x + hi.x) / 2 + math.cos(a) * k, (lo.y + hi.y) / 2 + math.sin(a) * k, 0), False, False)
        self.dz = dz

    def aim(self, view, job):
        lo, hi = self.lo, self.hi
        c = V((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2); e = V((hi.x - lo.x) / 2, (hi.y - lo.y) / 2, (hi.z - lo.z) / 2)
        rad = max(math.sqrt(e.x ** 2 + e.y ** 2 + (e.z * 1.3) ** 2), 60)
        dirs = {"far": (35, 12), "near": (35, 8), "front": (0, 8), "back": (180, 8), "right": (90, 8), "left": (-90, 8), "top": (35, 55)}
        yaw, pit = dirs[view]; yaw += job.get("yaw", 0)
        d = V(math.cos(math.radians(yaw)) * math.cos(math.radians(pit)), math.sin(math.radians(yaw)) * math.cos(math.radians(pit)), math.sin(math.radians(pit)))
        dist = rad / math.tan(math.radians(22.5)) * (1.12 if view != "near" else 1)
        p = c + d * dist
        if view == "near":
            want = max(50, min(350, rad * 0.45)) if "surface" not in job else 170
            s = c + V(0, 0, min(0, 170 - c.z) if c.z > 250 else 0); p = s + d * dist
            hit = unreal.SystemLibrary.line_trace_single(world(), p, s, unreal.TraceTypeQuery.ECC_VISIBILITY, True, [self.man, self.floor], unreal.DrawDebugTrace.NONE, True)
            q = hit.to_tuple()[4] if hit and hit.to_tuple()[0] else s
            p = q + d * want; c = q
        p.z = max(p.z, 25)
        self.cam.set_actor_location_and_rotation(p, unreal.MathLibrary.find_look_at_rotation(p, c), False, False)

    def save(self, name):
        unreal.RenderingLibrary.export_render_target(world(), self.rt, OUT, name + ".png")


def script():
    for c in ("r.Lumen.SampleFog 0", "r.Streaming.FullyLoadUsedTextures 1", "r.Streaming.PoolSize 0", "r.VT.MaxUploadsPerFrame 256", "r.Nanite.Streaming.MaxPendingPages 256", "t.MaxFPS 60"): cmd(c)
    global studio
    if not studio: studio = Studio()
    st = studio
    unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).editor_set_viewport_realtime(True)
    for _ in range(30): yield
    done = lambda j, v: os.path.exists(f"{OUT}/{j['id']}__{v}.png")
    for i, job in enumerate(JOBS):
        views = [v for v in job.get("views", ["far", "near"]) if not done(job, v)]
        if not views: continue
        try:
            ahead = [unreal.load_asset(j.get("mesh") or j["surface"]) for j in JOBS[i:i + 3]]  # meshes build side by side
            st.place(job)
            for _ in range(3): yield
            unreal.AutomationUtilsBlueprintLibrary.finish_all_asset_compilation()
            for k, v in enumerate(views):
                st.aim(v, job)
                for _ in range(int(job.get("warm", 45 if k == 0 else 30))): yield
                if k == 0: unreal.AutomationUtilsBlueprintLibrary.finish_all_asset_compilation(); yield; yield
                st.save(f"{job['id']}__{v}")
            unreal.log(f"shot {i + 1}/{len(JOBS)} {job['id']}")
        except Exception:
            unreal.log_error(f"FAILED {job['id']} {traceback.format_exc()}")
        if i % 25 == 24: st.clear(); unreal.SystemLibrary.collect_garbage()


studio = None


def run(jobs, out):
    """A generator that takes one step per editor tick; the studio is built once and reused."""
    global JOBS, OUT
    JOBS, OUT = jobs, out; os.makedirs(OUT, exist_ok=True)
    for _ in script():
        yield
        if studio: studio.cc.capture_scene()  # one frame of the picture per editor tick, so Lumen settles
    unreal.log("studio done")


def main():
    gen = run(json.load(open(sys.argv[1])), sys.argv[2])
    def tick(dt):
        try: next(gen); return
        except StopIteration: pass
        except Exception: unreal.log_error(traceback.format_exc())
        unreal.unregister_slate_post_tick_callback(handle); unreal.SystemLibrary.quit_editor()
    handle = unreal.register_slate_post_tick_callback(tick)


if __name__ == "__main__": main()
