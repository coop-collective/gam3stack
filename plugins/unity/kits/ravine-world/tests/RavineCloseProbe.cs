using System;
using System.IO;
using Gam3.Ravine;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Copy to Assets/Editor in an isolated project with a CloseFoliage.unity preview and a 12 m close canopy.
// Run Gam3.Tests.RavineCloseProbe.Run in a no-graphics batch editor without -quit.
namespace Gam3.Tests
{
    [InitializeOnLoad]
    public static class RavineCloseProbe
    {
        private const string PackKey = "Gam3.Ravine.CloseProbe.Pack";
        private static readonly Vector3[] Route =
        {
            new Vector3(70, 6, 64), // Thirty tied candidates.
            new Vector3(126, 20, 96), // The eye is more than 18 m above the trunk's base.
            new Vector3(106, 6, 96), // Retain at 20 m.
            new Vector3(102, 6, 96), // Exit at 24 m.
            new Vector3(106, 6, 96), // Do not re-enter at 20 m.
            new Vector3(109, 6, 96), // Re-enter at 17 m.
            new Vector3(129, 6, 96), // Close to the tree, but its fine cell is evicted.
            new Vector3(126, 6, 96)
        };
        private static readonly int[] Counts = { 24, 1, 1, 0, 0, 1, 0, 1 };
        private static int stage, movedFrame;

        static RavineCloseProbe() { EditorApplication.update += Tick; }

        public static void Run()
        {
            EditorSceneManager.OpenScene("Assets/Gam3RavinePreview/CloseFoliage.unity");
            RavineWorld world = FindWorld();
            string name = "Gam3CloseProbe-" + Guid.NewGuid().ToString("N");
            string folder = Path.Combine(Application.streamingAssetsPath, name);
            SessionState.SetString(PackKey, folder);
            WriteFixture(folder);
            world.PackDirectory = name;
            world.FineRadius = 0;
            world.ProxyRadius = 1;
            world.View.position = Route[0];
            EditorApplication.EnterPlaymode();
        }

        private static RavineWorld FindWorld() =>
            UnityEngine.Object.FindAnyObjectByType<RavineWorld>() ?? throw new InvalidOperationException("The preview has no RavineWorld.");

        private static void WriteFixture(string folder)
        {
            Directory.CreateDirectory(folder);
            File.WriteAllBytes(Path.Combine(folder, "height.r16"), new byte[65 * 65 * 2]);
            File.WriteAllBytes(Path.Combine(folder, "empty.bin"), Array.Empty<byte>());
            using (var instances = new BinaryWriter(File.Create(Path.Combine(folder, "canopies.bin"))))
            {
                for (int i = 0; i < 30; i++) WriteTree(instances, 70, 64);
                WriteTree(instances, 126, 96);
            }
            File.WriteAllText(Path.Combine(folder, "world.json"),
                @"{""format"":""gam3-ravine-v1"",""cellSizeM"":128,""heightGridSize"":65,""terrainMinM"":0,""terrainMaxM"":192,
                   ""cells"":[{""x"":0,""z"":0,""height"":""height.r16"",""objects"":""canopies.bin"",""proxy"":""empty.bin""},
                   {""x"":1,""z"":0,""height"":""height.r16"",""objects"":""empty.bin"",""proxy"":""empty.bin""}]}");
        }

        private static void WriteTree(BinaryWriter instances, float x, float z)
        {
            instances.Write(x);
            instances.Write(0f);
            instances.Write(z);
            instances.Write(0f);
            instances.Write(1f);
            instances.Write(0u);
        }

        private static void Tick()
        {
            string folder = SessionState.GetString(PackKey, "");
            if (folder.Length == 0 || !EditorApplication.isPlaying || Time.frameCount <= movedFrame) return;
            try
            {
                RavineWorld world = FindWorld();
                if (!world.enabled) throw new InvalidOperationException("The close foliage fixture disabled itself.");
                if (!world.WindowReady || world.PendingReadCount != 0) return;
                if (world.CloseFoliageCount != Counts[stage] || world.SuppressedFineCardCount != Counts[stage] ||
                    world.FineCellCount != 1 || world.SubmittedInstanceCount != 0)
                    throw new InvalidOperationException($"Close stage {stage} expected {Counts[stage]} exclusive replacements, " +
                        $"got {world.CloseFoliageCount} close and {world.SuppressedFineCardCount} suppressed.");
                Debug.Log($"GAM3RAVINE CLOSE PROBE: stage={stage} close={world.CloseFoliageCount} suppressed={world.SuppressedFineCardCount}");
                if (++stage < Route.Length)
                {
                    movedFrame = Time.frameCount;
                    world.View.position = Route[stage];
                    return;
                }
                Clean(folder);
                Debug.Log("GAM3RAVINE CLOSE PROBE: PASS");
                EditorApplication.Exit(0);
            }
            catch (Exception error)
            {
                Clean(folder);
                Debug.LogError("GAM3RAVINE CLOSE PROBE: " + error);
                EditorApplication.Exit(1);
            }
        }

        private static void Clean(string folder)
        {
            SessionState.EraseString(PackKey);
            Directory.Delete(folder, true);
            File.Delete(folder + ".meta");
        }
    }
}
