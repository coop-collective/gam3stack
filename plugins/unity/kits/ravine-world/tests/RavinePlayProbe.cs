using System;
using System.Linq;
using Gam3.Ravine;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Copy into Assets/Editor in an isolated 512 m pilot project. Run Gam3.Tests.RavinePlayProbe.Run with
// -executeMethod in a no-graphics batch editor without -quit. Exit after readiness, or fail on violation.
namespace Gam3.Tests
{
    [InitializeOnLoad]
    public static class RavinePlayProbe
    {
        private const string StageKey = "Gam3.Ravine.Smoke.Stage";
        private static readonly Vector3[] Route =
        {
            new Vector3(-64, 90, -64),
            new Vector3(192, 90, 192),
            new Vector3(-192, 90, -192)
        };
        private static readonly int[] FineCells = { 9, 4, 4 };
        private static readonly int[] ProxyCells = { 7, 5, 5 };

        static RavinePlayProbe()
        {
            EditorApplication.update += Tick;
        }

        public static void Run()
        {
            EditorSceneManager.OpenScene("Assets/Gam3RavinePreview/Ravine.unity");
            RavineWorld world = FindWorld();
            world.FineRadius = 1;
            world.ProxyRadius = 2;
            world.MaxReads = 1;
            world.MaxCellChangesPerFrame = 1;
            Move(world, 0);
            EditorApplication.EnterPlaymode();
        }

        private static RavineWorld FindWorld()
        {
            return UnityEngine.Object.FindAnyObjectByType<RavineWorld>()
                ?? throw new InvalidOperationException("The preview scene has no RavineWorld.");
        }

        private static void Move(RavineWorld world, int stage)
        {
            SessionState.SetInt(StageKey, stage);
            world.View.position = Route[stage];
        }

        private static void Tick()
        {
            int stage = SessionState.GetInt(StageKey, -1);
            if (stage < 0 || !EditorApplication.isPlaying) return;
            try
            {
                RavineWorld world = FindWorld();
                if (!world.enabled) throw new InvalidOperationException("RavineWorld disabled itself.");
                if (world.PendingReadCount > world.MaxReads)
                    throw new InvalidOperationException("The pending reads exceeded the configured budget.");
                if (!world.WindowReady || world.PendingReadCount != 0) return;

                Terrain[] tiles = Terrain.activeTerrains;
                if (world.FineCellCount != FineCells[stage] || world.ProxyCellCount != ProxyCells[stage] ||
                    world.ResidentCellCount != FineCells[stage] + ProxyCells[stage] || tiles.Length != FineCells[stage] ||
                    tiles.Any(tile => tile.GetComponent<TerrainCollider>() == null) || world.SubmittedInstanceCount != 0)
                    throw new InvalidOperationException($"Camera stage {stage} produced unexpected cell, collider or submission counts.");

                Terrain left = tiles.First(tile => tile.rightNeighbor != null);
                Terrain right = left.rightNeighbor;
                int edge = left.terrainData.heightmapResolution - 1;
                for (int sample = 0; sample <= edge; sample++)
                {
                    if (Mathf.Abs(left.terrainData.GetHeight(edge, sample) - right.terrainData.GetHeight(0, sample)) > .005f)
                        throw new InvalidOperationException($"Camera stage {stage} has a mismatched terrain border at sample {sample}.");
                }

                Debug.Log($"GAM3RAVINE PROBE: stage={stage} fine={world.FineCellCount} proxy={world.ProxyCellCount} colliders={tiles.Length} border={edge + 1}");
                if (stage + 1 < Route.Length)
                {
                    Move(world, stage + 1);
                    return;
                }
                SessionState.EraseInt(StageKey);
                Debug.Log("GAM3RAVINE PROBE: PASS");
                EditorApplication.Exit(0);
            }
            catch (Exception error)
            {
                SessionState.EraseInt(StageKey);
                Debug.LogError("GAM3RAVINE PROBE: " + error);
                EditorApplication.Exit(1);
            }
        }
    }
}
