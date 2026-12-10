using System;
using Gam3.Ravine;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Copy into Assets/Editor of an isolated project. Build Horizon.unity from the 4096 m horizon pack at view 3,
// then execute Gam3.Tests.RavineHorizonProbe.Run in a no-graphics batch editor without -quit.
namespace Gam3.Tests
{
    [InitializeOnLoad]
    public static class RavineHorizonProbe
    {
        private const string Active = "Gam3.Ravine.HorizonProbe.Active";
        private const int WorldCells = 1024, WorldPages = 64;
        private static int stage, movedFrame;
        private static bool restored;

        static RavineHorizonProbe() { EditorApplication.update += Tick; }

        public static void Run()
        {
            EditorSceneManager.OpenScene("Assets/Gam3RavinePreview/Horizon.unity");
            RavineWorld world = FindWorld();
            world.FineRadius = 1;
            world.ProxyRadius = 2;
            world.HorizonPageRadius = 8;
            world.MaxReads = 1;
            world.MaxCellChangesPerFrame = 1;
            world.MaxHorizonReads = 2;
            world.MaxHorizonPageChangesPerFrame = 1;
            SessionState.SetBool(Active, true);
            EditorApplication.EnterPlaymode();
        }

        private static RavineWorld FindWorld() =>
            UnityEngine.Object.FindAnyObjectByType<RavineWorld>() ?? throw new InvalidOperationException("Preview has no RavineWorld.");

        private static void Tick()
        {
            if (!SessionState.GetBool(Active, false) || !EditorApplication.isPlaying) return;
            try
            {
                RavineWorld world = FindWorld();
                if (!world.enabled || !world.HasHorizon) throw new InvalidOperationException("Horizon pack did not initialize.");
                if (world.HorizonPendingReadCount > world.MaxHorizonReads)
                    throw new InvalidOperationException("Horizon reads exceeded their cap.");
                if (!world.HorizonReady || world.HorizonLoadedPageCount != WorldPages) return;
                if (Time.frameCount <= movedFrame) return;
                int nearCount = world.FineCellCount + world.ProxyCellCount;
                if (nearCount + world.HorizonCellCount != WorldCells)
                    throw new InvalidOperationException("A horizon child was submitted twice or dropped during handoff.");
                if (stage > 0 && world.HorizonCellCount > WorldCells - 25) restored = true;
                if (!world.WindowReady || world.PendingReadCount != 0) return;
                if (world.HorizonLoadedPageCount != WorldPages || world.HorizonResidentPageCount != WorldPages ||
                    world.HorizonCrownCount <= 0 || nearCount != 25 || world.FineCellCount != 9 ||
                    world.HorizonTerrainBatchCount < 1 || world.HorizonTerrainBatchCount >= world.HorizonCellCount ||
                    world.HorizonCrownBatchCount < 1 || world.HorizonCrownBatchCount >= world.HorizonCellCount ||
                    Terrain.activeTerrains.Length != 9 || world.SubmittedInstanceCount != 0)
                    throw new InvalidOperationException($"Unexpected page, crown or collider state at stage {stage}.");
                Debug.Log($"GAM3RAVINE HORIZON PROBE: stage={stage} pages={world.HorizonLoadedPageCount} " +
                    $"fine={world.FineCellCount} medium={world.ProxyCellCount} horizon={world.HorizonCellCount} " +
                    $"crowns={world.HorizonCrownCount} terrainBatches={world.HorizonTerrainBatchCount} crownBatches={world.HorizonCrownBatchCount}");
                if (stage++ == 0)
                {
                    movedFrame = Time.frameCount;
                    world.View.position = new Vector3(-1728, 160, 1728);
                    return;
                }
                if (!restored) throw new InvalidOperationException("Horizon children did not restore when the earlier window was evicted.");
                SessionState.EraseBool(Active);
                Debug.Log("GAM3RAVINE HORIZON PROBE: PASS");
                EditorApplication.Exit(0);
            }
            catch (Exception error)
            {
                SessionState.EraseBool(Active);
                Debug.LogError("GAM3RAVINE HORIZON PROBE: " + error);
                EditorApplication.Exit(1);
            }
        }
    }
}
