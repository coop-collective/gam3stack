using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Xml;
using UnityEngine;
using UnityEngine.Rendering;
using Debug = UnityEngine.Debug;

namespace Gam3.Ravine
{
    [DisallowMultipleComponent]
    [DefaultExecutionOrder(-100)]
    public sealed class RavineRouteRunner : MonoBehaviour
    {
        private const string RouteFormat = "gam3-ravine-route-v1";
        private const int StableFrames = 3;
        private const int MaxTravelFrames = 4096;
        private const double StopTimeoutMs = 120000;
        private static readonly double MillisecondsPerTick = 1000.0 / Stopwatch.Frequency;

        [Serializable] private sealed class Route
        {
            public string format = null, packSha256 = null, manifestSha256 = null;
            public int sampleFrames = 8;
            public Stop[] stops = null;
        }

        [Serializable] private sealed class Stop
        {
            public string id = null;
            public float[] eye = null, target = null;
            [NonSerialized] public int travelFrames;
        }

        [Serializable] private sealed class Result
        {
            public string format = "gam3-ravine-route-result-v1", engine = "unity";
            public string renderer, packSha256;
            public bool rendered;
            [NonSerialized] public StopResult[] stops;
        }

        [Serializable] private sealed class StopResult
        {
            public string id;
            public int fine, medium, horizon, close;
            public double settleMs;
            public double[] frameMs;
            public ObserverTerrain observerTerrain;
            [NonSerialized] public int? skylinePages, skylineStands;
            [NonSerialized] public TravelResult travel;
        }

        [Serializable] private sealed class TravelResult
        {
            public double[] frameMs;
            public int minTerrain = int.MaxValue, maxTerrain, pendingFrames;
            public ObserverTerrain observerTerrain = new ObserverTerrain();
        }

        [Serializable] private sealed class ObserverTerrain
        {
            public int @checked, missing;

            public void Sample(RavineWorld world)
            {
                var sample = world.RouteObserverTerrain();
                @checked += sample.checkedCells;
                missing += sample.missing;
            }
        }

        private RavineWorld world;
        private Camera camera;
        private Route route;
        private Result result;
        private List<double> samples;
        private TravelResult travel;
        private Vector3 travelEye, stopEye;
        private Quaternion stopRotation;
        private (int fine, int medium, int horizon, int close) counts;
        private long stopStarted, previousFrameTime;
        private int stopIndex, lastFrame, stableFrames, travelFrame;
        private double settleMs;
        private bool Traveling => travel != null && travelFrame < travel.frameMs.Length;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void StartRequestedRoute()
        {
            string[] args = Environment.GetCommandLineArgs();
            int index = Array.IndexOf(args, "-gam3Route");
            if (index < 0) return;
            try
            {
                if (index + 1 == args.Length || args[index + 1].StartsWith("-", StringComparison.Ordinal))
                    throw new ArgumentException("-gam3Route requires a route JSON file.");
                RavineWorld world = FindAnyObjectByType<RavineWorld>();
                if (world == null || !world.isActiveAndEnabled || world.View == null)
                    throw new InvalidOperationException("Open a ravine preview with an enabled RavineWorld and an assigned view.");
                Route route = Load(args[index + 1], world);
                world.gameObject.AddComponent<RavineRouteRunner>().Begin(world, route);
            }
            catch (Exception error) { ReportFailure(error); }
        }

        private static Route Load(string path, RavineWorld world)
        {
            string json = File.ReadAllText(path);
            var route = new Route();
            JsonUtility.FromJsonOverwrite(json, route);
            if (route.format != RouteFormat || !IsDigest(route.packSha256) ||
                route.sampleFrames < 1 || route.sampleFrames > 120 || route.stops == null || route.stops.Length == 0)
                throw new InvalidDataException("Expected a ravine route with a pack SHA-256, 1 to 120 sample frames, and at least one stop.");
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (Stop stop in route.stops)
            {
                if (stop == null || string.IsNullOrWhiteSpace(stop.id) || !ids.Add(stop.id) ||
                    !IsPoint(stop.eye) || !IsPoint(stop.target))
                    throw new InvalidDataException("Each route stop needs a unique ID and finite eye and target coordinates.");
                _ = Direction(stop);
            }
            ReadTravelFrames(json, route.stops);
            if (route.manifestSha256 != null)
            {
                if (!IsDigest(route.manifestSha256))
                    throw new InvalidDataException("Invalid route manifest SHA-256.");
                string pack = RavineWire.Inside(Application.streamingAssetsPath, world.PackDirectory);
                using var file = File.OpenRead(Path.Combine(pack, "world.json"));
                using var sha = SHA256.Create();
                string actual = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                if (!actual.Equals(route.manifestSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("The route's manifest SHA-256 differs from the preview pack's world.json.");
            }
            return route;
        }

        private static void ReadTravelFrames(string json, Stop[] stops)
        {
            // Keep the JSON token type so an omitted field and an invalid value cannot both become zero.
            using var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(json), XmlDictionaryReaderQuotas.Max);
            var document = new XmlDocument();
            document.Load(reader);
            XmlNodeList entries = document.SelectNodes("/root/stops[last()]/item");
            if (entries.Count != stops.Length) throw new InvalidDataException("Invalid ravine route stop list.");
            for (int i = 0; i < stops.Length; i++)
            {
                if (!(entries[i].SelectSingleNode("travelFrames[last()]") is XmlElement field)) continue;
                if (field.GetAttribute("type") != "number" ||
                    !double.TryParse(field.InnerText, NumberStyles.Float, CultureInfo.InvariantCulture, out double frames) ||
                    !(frames >= 0 && frames <= MaxTravelFrames) || frames != Math.Floor(frames))
                    throw new InvalidDataException($"Route stop {stops[i].id} travelFrames must be an integer from 0 to {MaxTravelFrames}.");
                if (i == 0 && frames != 0)
                    throw new InvalidDataException("The first ravine route stop must have zero travelFrames.");
                stops[i].travelFrames = (int)frames;
            }
        }

        private static bool IsDigest(string value)
        {
            if (value == null || value.Length != 64) return false;
            foreach (char ch in value)
                if (!Uri.IsHexDigit(ch)) return false;
            return true;
        }

        private static bool IsPoint(float[] point) => point?.Length == 3 &&
            RavineWire.Finite(point[0]) && RavineWire.Finite(point[1]) && RavineWire.Finite(point[2]);

        private static Vector3 Direction(Stop stop)
        {
            double x = (double)stop.target[0] - stop.eye[0], y = (double)stop.target[1] - stop.eye[1];
            double z = (double)stop.target[2] - stop.eye[2];
            double length = Math.Sqrt(x * x + y * y + z * z);
            if (length == 0) throw new InvalidDataException($"Route stop {stop.id} needs a target distinct from its eye.");
            return new Vector3((float)(x / length), (float)(y / length), (float)(z / length));
        }

        private void Begin(RavineWorld targetWorld, Route input)
        {
            world = targetWorld;
            route = input;
            camera = world.View.GetComponent<Camera>();
            var device = SystemInfo.graphicsDeviceType;
            bool rendered = device != GraphicsDeviceType.Null;
            if (rendered && (camera == null || !camera.isActiveAndEnabled))
                throw new InvalidOperationException("A rendered ravine route needs an active Camera on the tracked view.");
            result = new Result
            {
                renderer = rendered ? $"{device} ({SystemInfo.graphicsDeviceName})" : device.ToString(),
                rendered = rendered,
                packSha256 = route.packSha256,
                stops = new StopResult[route.stops.Length]
            };
            samples = new List<double>(route.sampleFrames);
            if (rendered)
            {
                Camera.onPostRender += CameraFinished;
                RenderPipelineManager.endCameraRendering += PipelineCameraFinished;
            }
            BeginStop(Stopwatch.GetTimestamp());
        }

        private void BeginStop(long now)
        {
            Stop stop = route.stops[stopIndex];
            stopEye = Eye(stop);
            stopRotation = Quaternion.LookRotation(Direction(stop));
            lastFrame = Time.frameCount;
            stableFrames = 0;
            samples.Clear();
            travelFrame = 0;
            if (stop.travelFrames == 0)
            {
                travel = null;
                stopStarted = now;
                ApplyPose(stopEye);
                return;
            }

            travelEye = Eye(route.stops[stopIndex - 1]);
            travel = new TravelResult { frameMs = new double[stop.travelFrames] };
            previousFrameTime = now;
        }

        private static Vector3 Eye(Stop stop) => new Vector3(stop.eye[0], stop.eye[1], stop.eye[2]);

        private void ApplyPose(Vector3 eye) => world.View.SetPositionAndRotation(world.transform.position + eye, stopRotation);

        private void Update()
        {
            if (!Traveling || world == null || !world.isActiveAndEnabled || world.View == null) return;

            // Apply each flight pose before RavineWorld.Update chooses and submits its terrain.
            int step = travelFrame + 1;
            if (step == travel.frameMs.Length)
            {
                stopStarted = Stopwatch.GetTimestamp();
                ApplyPose(stopEye);
                return;
            }

            double fraction = (double)step / travel.frameMs.Length;
            double remaining = 1 - fraction;
            ApplyPose(new Vector3((float)(travelEye.x * remaining + stopEye.x * fraction),
                (float)(travelEye.y * remaining + stopEye.y * fraction),
                (float)(travelEye.z * remaining + stopEye.z * fraction)));
        }

        private void LateUpdate()
        {
            if (result == null) return;
            if (world == null || !world.isActiveAndEnabled || world.View == null)
            {
                Fail(new InvalidOperationException("The route lost its active ravine view."));
                return;
            }
            long now = Stopwatch.GetTimestamp();
            long deadlineStarted = Traveling ? previousFrameTime : stopStarted;
            if ((now - deadlineStarted) * MillisecondsPerTick >= StopTimeoutMs)
            {
                string action = Traveling ? "sample a flight frame" : "settle and sample";
                Fail(new TimeoutException($"Route stop {route.stops[stopIndex].id} did not {action} within 120 seconds."));
                return;
            }
            if (!result.rendered) ReadFrame(now);
        }

        private void CameraFinished(Camera finished)
        {
            if (isActiveAndEnabled && finished == camera) ReadFrame(Stopwatch.GetTimestamp());
        }

        private void PipelineCameraFinished(ScriptableRenderContext context, Camera finished) => CameraFinished(finished);

        private void ReadFrame(long now)
        {
            if (Time.frameCount <= lastFrame) return;
            lastFrame = Time.frameCount;
            if (Traveling)
            {
                int terrain = world.FineCellCount + world.ProxyCellCount + world.HorizonCellCount;
                travel.frameMs[travelFrame++] = (now - previousFrameTime) * MillisecondsPerTick;
                travel.minTerrain = Math.Min(travel.minTerrain, terrain);
                travel.maxTerrain = Math.Max(travel.maxTerrain, terrain);
                if (!world.RouteSelectionReady) travel.pendingFrames++;
                travel.observerTerrain.Sample(world);
                previousFrameTime = now;
                return;
            }
            if (!world.RouteSelectionReady)
            {
                stableFrames = 0;
                samples.Clear();
                return;
            }
            var current = (world.FineCellCount, world.ProxyCellCount, world.HorizonCellCount, world.CloseFoliageCount);
            Stop stop = route.stops[stopIndex];
            if (stop.id == "outside" && (current != (0, 0, 0, 0) ||
                world.ResidentCellCount != 0 || world.HorizonResidentPageCount != 0 || world.SkylinePageCount != 0 || world.SkylineStandCount != 0))
            {
                Fail(new InvalidDataException("The outside stop still selects terrain or foliage. Place its eye beyond the streaming windows."));
                return;
            }
            if (stableFrames == 0 || current != counts)
            {
                counts = current;
                stableFrames = 1;
                samples.Clear();
                return;
            }
            stableFrames++;
            if (stableFrames == StableFrames)
            {
                settleMs = (now - stopStarted) * MillisecondsPerTick;
                previousFrameTime = now;
                return;
            }
            if (stableFrames < StableFrames) return;
            samples.Add((now - previousFrameTime) * MillisecondsPerTick);
            previousFrameTime = now;
            if (samples.Count != route.sampleFrames) return;

            var observer = new ObserverTerrain();
            observer.Sample(world);
            result.stops[stopIndex++] = new StopResult { id = stop.id, fine = counts.fine, medium = counts.medium,
                horizon = counts.horizon, close = counts.close, settleMs = settleMs, frameMs = samples.ToArray(),
                observerTerrain = observer, skylinePages = world.HasSkyline ? world.SkylinePageCount : (int?)null,
                skylineStands = world.HasSkylineCanopy ? world.SkylineStandCount : (int?)null, travel = travel };
            if (stopIndex < route.stops.Length)
            {
                BeginStop(now);
                return;
            }
            enabled = false;
            Debug.Log("GAM3_RAVINE_ROUTE " + ResultJson());
            Exit(0);
        }

        private string ResultJson()
        {
            var json = new StringBuilder(JsonUtility.ToJson(result));
            json.Length--;
            json.Append(",\"stops\":[");
            foreach (StopResult stop in result.stops)
            {
                string serialized = JsonUtility.ToJson(stop);
                json.Append(serialized, 0, serialized.Length - 1);
                if (stop.skylinePages.HasValue)
                    json.Append(",\"skylinePages\":").Append(stop.skylinePages.Value.ToString(CultureInfo.InvariantCulture));
                if (stop.skylineStands.HasValue)
                    json.Append(",\"skylineStands\":").Append(stop.skylineStands.Value.ToString(CultureInfo.InvariantCulture));
                if (stop.travel != null)
                    json.Append(",\"travel\":").Append(JsonUtility.ToJson(stop.travel));
                json.Append("},");
            }
            json.Length--;
            return json.Append("]}").ToString();
        }

        private void OnDisable()
        {
            Camera.onPostRender -= CameraFinished;
            RenderPipelineManager.endCameraRendering -= PipelineCameraFinished;
        }

        private void Fail(Exception error)
        {
            enabled = false;
            ReportFailure(error);
        }

        private static void ReportFailure(Exception error)
        {
            Debug.LogError("GAM3_RAVINE_ROUTE_ERROR " + error.Message);
            Exit(1);
        }

        private static void Exit(int code)
        {
#if UNITY_EDITOR
            UnityEditor.EditorApplication.update += ExitEditor;

            void ExitEditor()
            {
                UnityEditor.EditorApplication.update -= ExitEditor;
                UnityEditor.EditorApplication.Exit(code);
            }
#else
            Application.Quit(code);
#endif
        }
    }
}
