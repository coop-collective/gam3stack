using System.Collections.Generic;
using UnityEngine;

namespace Gam3.Ravine
{
    internal static class RavinePreviewGeometry
    {
        private sealed class Geometry
        {
            public readonly List<Vector3> Vertices = new List<Vector3>();
            public readonly List<int> Triangles = new List<int>();

            public void Rings(Vector3 center, Vector3 radius, int sides, int rings, int seed)
            {
                int start = Vertices.Count;
                for (int row = 0; row < rings; row++)
                {
                    float latitude = -1.45f + 2.9f * row / (rings - 1);
                    float wave = Mathf.Cos(latitude);
                    for (int side = 0; side < sides; side++)
                    {
                        float angle = side * (2 * Mathf.PI / sides);
                        float jitter = 0.86f + 0.25f * (0.5f + 0.5f * Mathf.Sin(side * 19 + row * 47 + seed * 3));
                        var normal = new Vector3(Mathf.Cos(angle) * wave * jitter, Mathf.Sin(latitude), Mathf.Sin(angle) * wave * jitter);
                        Vertices.Add(center + Vector3.Scale(normal, radius));
                        if (row == 0) continue;
                        int a = start + (row - 1) * sides + side;
                        int b = start + (row - 1) * sides + (side + 1) % sides;
                        Triangle(a, a + sides, b);
                        Triangle(b, a + sides, b + sides);
                    }
                }
                int bottom = Vertices.Count;
                Vertices.Add(center - Vector3.up * radius.y);
                int top = Vertices.Count;
                Vertices.Add(center + Vector3.up * radius.y);
                for (int i = 0; i < sides; i++)
                {
                    int next = (i + 1) % sides;
                    Triangle(bottom, start + i, start + next);
                    Triangle(top, start + (rings - 1) * sides + next, start + (rings - 1) * sides + i);
                }
            }

            public void Blade(Vector3 center, Vector3 direction, float width)
            {
                int start = Vertices.Count;
                Vector3 edge = Vector3.Cross(direction, Vector3.forward).normalized * width;
                if (edge.sqrMagnitude < 0.0001f) edge = Vector3.right * width;
                Vertices.Add(center - edge);
                Vertices.Add(center + edge);
                Vertices.Add(center + direction);
                Triangle(start, start + 1, start + 2);
                Vertices.Add(center + edge);
                Vertices.Add(center - edge);
                Vertices.Add(center + direction);
                Triangle(start + 3, start + 4, start + 5);
            }

            private void Triangle(int a, int b, int c)
            {
                Triangles.Add(a); Triangles.Add(b); Triangles.Add(c);
            }
        }

        internal static Mesh Create(int palette, string name)
        {
            var branches = new Geometry();
            var cover = new Geometry();
            switch (palette)
            {
                case 0:
                case 1:
                {
                    float height = palette == 0 ? 12 : 4;
                    float thickness = height * 0.034f;
                    branches.Rings(new Vector3(0, height * 0.35f, 0), new Vector3(thickness, height * 0.39f, thickness), 6, 6, 2);
                    cover.Rings(new Vector3(0, height * 0.78f, 0), new Vector3(height * 0.25f, height * 0.22f, height * 0.22f), 8, 5, 12);
                    cover.Rings(new Vector3(height * 0.18f, height * 0.56f, height * 0.12f),
                        new Vector3(height * 0.18f, height * 0.16f, height * 0.16f), 7, 5, 5);
                    cover.Rings(new Vector3(-height * 0.16f, height * 0.62f, -height * 0.1f),
                        new Vector3(height * 0.17f, height * 0.18f, height * 0.18f), 7, 5, 1);
                    break;
                }
                case 2:
                    cover.Rings(new Vector3(0, .54f, 0), new Vector3(.9f, .65f, .68f), 8, 4, 13);
                    cover.Rings(new Vector3(.65f, .37f, -.25f), new Vector3(.61f, .42f, .48f), 6, 4, 6);
                    break;
                case 3:
                    for (int i = 0; i < 4; i++)
                    {
                        float angle = i * 2.39f;
                        cover.Blade(new Vector3(Mathf.Cos(angle) * .07f, 0, Mathf.Sin(angle) * .07f),
                            new Vector3(Mathf.Cos(angle) * .19f, .25f + .03f * i, Mathf.Sin(angle) * .19f), .039f);
                    }
                    break;
                case 4:
                    cover.Rings(new Vector3(0, 2.2f, 0), new Vector3(4.5f, 3.8f, 3.25f), 8, 5, 41);
                    break;
                case 5:
                    for (int i = 0; i < 7; i++)
                    {
                        float z = .06f * Mathf.Sin(i * 1.2f);
                        float x = .16f * Mathf.Cos(i * 2.39f);
                        cover.Blade(new Vector3(x, .15f - i * .24f, z), new Vector3(x * 1.1f, -.35f, .09f), .19f);
                    }
                    break;
                default:
                    cover.Rings(new Vector3(-1.6f, 5.1f, 0), new Vector3(4.8f, 4.6f, 4.0f), 8, 4, 1);
                    cover.Rings(new Vector3(2.1f, 5.9f, -.6f), new Vector3(4.1f, 4.3f, 4.7f), 7, 4, 2);
                    break;
            }

            var mesh = new Mesh { name = name };
            bool woody = branches.Vertices.Count > 0;
            if (woody)
            {
                int offset = cover.Vertices.Count;
                cover.Vertices.AddRange(branches.Vertices);
                for (int i = 0; i < branches.Triangles.Count; i++) branches.Triangles[i] += offset;
            }
            mesh.SetVertices(cover.Vertices);
            mesh.subMeshCount = woody ? 2 : 1;
            mesh.SetTriangles(cover.Triangles, 0);
            if (woody) mesh.SetTriangles(branches.Triangles, 1);
            mesh.RecalculateNormals();
            return mesh;
        }
    }
}
