using System;
using System.Globalization;
using System.IO;
using Gam3.Ravine;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace Gam3.Anim
{
    // Editor script for a Unity project with the ravine-world kit: put it in an Editor folder and run
    //   node Tools/gam3/unity_run.mjs exec Gam3.Anim.RavineFlight.Capture --profile human --stay -- -gam3Scene S ...
    // The README hero used: -gam3From -1300,1100 -gam3To -1338,883 -gam3Above 40,65 -gam3Look -170,9 -gam3Frames 120
    // Capture a straight glide as settled frames: every stop waits until streaming is done and the instance count holds.
    // -gam3Scene S -gam3From x,z -gam3To x,z -gam3Above a,b -gam3Look yaw,pitch -gam3Frames N -gam3Size W,H -gam3OutDir D
    public static class RavineFlight
    {
        static string Arg(string name)
        {
            string[] a = Environment.GetCommandLineArgs();
            int i = Array.IndexOf(a, name);
            return i >= 0 && i + 1 < a.Length ? a[i + 1] : null;
        }
        static float[] Floats(string name, string fallback) =>
            Array.ConvertAll((Arg(name) ?? fallback).Split(','), s => float.Parse(s, CultureInfo.InvariantCulture));

        static RavineWorld world;
        static Camera camera;
        static int index, frames, stable, probe, lastSubmitted = -1;
        static float baseY = float.NaN;
        static double deadline;
        static string outDir;

        public static void Capture()
        {
            EditorSettings.enterPlayModeOptionsEnabled = true;
            EditorSettings.enterPlayModeOptions = EnterPlayModeOptions.DisableDomainReload | EnterPlayModeOptions.DisableSceneReload;
            QualitySettings.shadowDistance = 250;
            QualitySettings.shadowCascades = 4;
            QualitySettings.shadowResolution = ShadowResolution.VeryHigh;
            QualitySettings.shadows = ShadowQuality.All;
            QualitySettings.lodBias = 4;
            QualitySettings.anisotropicFiltering = AnisotropicFiltering.ForceEnable;
            EditorSceneManager.OpenScene(Arg("-gam3Scene"));
            frames = int.Parse(Arg("-gam3Frames") ?? "120");
            outDir = Path.GetFullPath(Arg("-gam3OutDir") ?? "Shots/flight");
            Directory.CreateDirectory(outDir);
            index = 0; deadline = EditorApplication.timeSinceStartup + 3000;
            EditorApplication.update += Tick;
            EditorApplication.EnterPlaymode();
        }

        static Vector3 Stop(int i)
        {
            float[] a = Floats("-gam3From", "0,0"), b = Floats("-gam3To", "0,0"), h = Floats("-gam3Above", "40,40");
            float k = frames > 1 ? (float)i / (frames - 1) : 0;
            float x = Mathf.Lerp(a[0], b[0], k), z = Mathf.Lerp(a[1], b[1], k);
            return new Vector3(x, baseY + Mathf.Lerp(h[0], h[1], k), z);
        }

        static void Tick()
        {
            try
            {
                if (!EditorApplication.isPlaying) return;
                if (EditorApplication.timeSinceStartup > deadline) throw new TimeoutException($"index={index}");
                if (world == null)
                {
                    world = UnityEngine.Object.FindFirstObjectByType<RavineWorld>();
                    camera = world.View.GetComponent<Camera>();
                    float[] from = Floats("-gam3From", "0,0"), look = Floats("-gam3Look", "0,8");
                    camera.transform.SetPositionAndRotation(new Vector3(from[0], 400, from[1]), Quaternion.Euler(look[1], look[0], 0));
                    camera.fieldOfView = 55;
                    return;
                }
                if (float.IsNaN(baseY))
                {
                    if (++probe < 3 || !world.WindowReady) return;
                    Physics.SyncTransforms();
                    float[] from = Floats("-gam3From", "0,0");
                    if (!Physics.Raycast(new Vector3(from[0], 2000, from[1]), Vector3.down, out RaycastHit hit, 4000)) return;
                    baseY = hit.point.y;
                    camera.transform.position = Stop(0);
                    return;
                }
                bool ready = world.WindowReady && (!world.HasHorizon || world.HorizonReady) && world.PendingReadCount == 0 &&
                             world.HorizonPendingReadCount == 0 && !ShaderUtil.anythingCompiling;
                if (!ready) { stable = 0; return; }
                if (world.SubmittedInstanceCount != lastSubmitted) { lastSubmitted = world.SubmittedInstanceCount; stable = 0; return; }
                if (++stable < (index == 0 ? 10 : 3)) return;
                Shoot(Path.Combine(outDir, $"f{index:D4}.png"));
                if (++index >= frames)
                {
                    Debug.Log($"GAM3FLIGHT: ok frames={frames} dir={outDir}");
                    EditorApplication.update -= Tick;
                    EditorApplication.Exit(0);
                    return;
                }
                camera.transform.position = Stop(index);
                stable = 0;
            }
            catch (Exception e)
            {
                Debug.LogError("GAM3FLIGHT: FAILED " + e);
                EditorApplication.update -= Tick;
                EditorApplication.Exit(1);
            }
        }

        static void Shoot(string output)
        {
            float[] size = Floats("-gam3Size", "1600,800");
            int w = (int)size[0], h = (int)size[1];
            var rt = new RenderTexture(w, h, 24, RenderTextureFormat.ARGB32) { antiAliasing = 8 };
            camera.targetTexture = rt;
            camera.Render();
            RenderTexture.active = rt;
            var tex = new Texture2D(w, h, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
            tex.Apply();
            RenderTexture.active = null;
            camera.targetTexture = null;
            File.WriteAllBytes(output, tex.EncodeToPNG());
            UnityEngine.Object.DestroyImmediate(tex);
            rt.Release(); UnityEngine.Object.DestroyImmediate(rt);
        }
    }
}
