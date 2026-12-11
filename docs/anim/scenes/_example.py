"""Template scene: a wrong-vs-right split with a terminal. Copy, rename, and keep main() and the run() call."""
from kit import *

def scene(t):
    im, d = frame()
    title(d, "Read the verdict, not the vibe", "Example scene. Delete me.")
    a, b = split(d)
    terminal(d, (a[0] + 12, a[1] + 44, a[2] - 12, a[3] - 12), [("$ done!", BAD)])
    terminal(d, (b[0] + 12, b[1] + 44, b[2] - 12, b[3] - 12),
             [("$ node Tools/gam3/unity_run.mjs compile", TEXT), (typed("GAM3UNITY: ok compile errors=0", t - .5), GOOD)],
             cursor=True, t=t)
    return im

def main():
    run(scene, "_example", 2.0)

if __name__ == "__main__":
    main()
