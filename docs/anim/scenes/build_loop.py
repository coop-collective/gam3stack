"""The agent runs the game before it says done: a compile check with the real compiler error, a fix, then a run."""
from kit import *
from PIL import Image

SECONDS = 8.0
SPLIT = 292          # left panel is narrower: the right one carries the terminal


def panels(d, left, right, top=78, bottom=380, gap=14):
    a = (16, top, SPLIT - gap / 2, bottom); b = (SPLIT + gap / 2, top, W - 16, bottom)
    for box, label, col in ((a, left, BAD), (b, right, GOOD)):
        rect(d, *box, fill=PANEL, outline=LINE, r=10)
        pill(d, box[0] + 12, box[1] + 10, label, col)
    return a, b


def steps(d, x, y, names, active, done, skipped=()):
    """A row of small step chips joined by arrows. active: index lit now; done: indices finished."""
    for i, (s, col) in enumerate(names):
        w = text_w(s, 12, "bold") + 14
        if i in skipped:
            rect(d, x, y, x + w, y + 20, outline=LINE, r=10)
            text(d, x + w / 2, y + 10, s, 12, mix(MUTED, PANEL, .45), "bold", "mm")
            line(d, [(x + 5, y + 10), (x + w - 5, y + 10)], mix(BAD, PANEL, .2), 1.5)
        else:
            lit = i == active
            c = col if (lit or i in done) else mix(MUTED, PANEL, .35)
            rect(d, x, y, x + w, y + 20, fill=mix(c, PANEL, .75 if lit else .88), outline=c, width=2 if lit else 1, r=10)
            text(d, x + w / 2, y + 10, s, 12, c, "bold", "mm")
        x += w
        if i < len(names) - 1:
            text(d, x + 9, y + 10, "→", 12, MUTED, "sans", "mm")
            x += 18


CMD_C = "$ node Tools/gam3/unity_run.mjs compile --profile blind"
CMD_T = "$ node Tools/gam3/unity_run.mjs test --profile blind"
ERR = "Assets/Scripts/Player.cs(42,17): error CS0103: The name ..."


def right_lines(t):
    L = []
    L.append((typed(CMD_C, t - .3, 70), TEXT))
    if t > 1.35: L.append((ERR, BAD))
    if t > 1.65: L.append(("GAM3UNITY: FAILED compile errors=1 profile=blind ...", BAD))
    if t > 2.3: L.append(("# fix line 42: declare jumpCount", MUTED))
    if t > 3.0: L.append((typed(CMD_C, t - 3.0, 70), TEXT))
    if t > 4.0: L.append(("GAM3UNITY: ok compile errors=0 profile=blind ...", GOOD))
    if t > 4.5: L.append((typed(CMD_T, t - 4.5, 80), TEXT))
    if t > 5.6: L.append(("GAM3UNITY: ok test EditMode total=12 passed=12 failed=0", GOOD))
    return L


def content(t):
    im, d = frame()
    title(d, "The agent runs the game before it says done",
          "unity-driver · ue-driver · unity-batch-loop · unreal-editor-loop")
    a, b = panels(d, "Edit, then \"done\"", "Edit, compile, fix, run")

    # ---- left: the agent declares success; the build it never ran is broken
    lx0, ly0, lx1, ly1 = a
    steps(d, lx0 + 12, ly0 + 44, [("edit", BLUE), ("compile", BLUE), ("done", WARN)],
          active=0 if t < 1.0 else 2, done={0} if t >= 1.0 else set(), skipped=(1,))
    cy = ly0 + 78
    rect(d, lx0 + 12, cy, lx1 - 12, cy + 74, fill=(30, 36, 45), outline=LINE, r=8)
    text(d, lx0 + 24, cy + 8, "agent", 12, MUTED, "bold")
    text(d, lx0 + 24, cy + 28, typed("Edited Player.cs: double jump.", t - .2, 45), 13, TEXT)
    if t > 1.2:
        k = phase(t, 1.2, 1.5)
        text(d, lx0 + 24, cy + 48, "Done, the change works.", 13, mix(PANEL, WARN, k), "bold")
    # the real build, which nobody looked at
    if t > 2.4:
        k = phase(t, 2.4, 3.0)
        tb = (lx0 + 12, cy + 86, lx1 - 12, ly1 - 12)
        rect(d, *tb, fill=mix(PANEL, (10, 12, 16), k), outline=mix(PANEL, BAD, k * .8), r=8)
        text(d, tb[0] + 12, tb[1] + 10, "the compile nobody ran", 12, mix(PANEL, MUTED, k), "bold")
        for i, s in enumerate(["Player.cs(42,17):", "error CS0103: The name", "'jumpCount' does not exist"]):
            text(d, tb[0] + 12, tb[1] + 30 + i * 18, s, 12, mix(PANEL, BAD, k), "mono")
        if t > 3.4:
            k2 = phase(t, 3.4, 3.9)
            text(d, tb[0] + 12, tb[3] - 40, "With a compile error Unity loads", 12, mix(PANEL, MUTED, k2))
            text(d, tb[0] + 12, tb[3] - 23, "none of the project's scripts.", 12, mix(PANEL, MUTED, k2))

    # ---- right: compile, read the error, fix, compile, run
    rx0, ry0, rx1, ry1 = b
    act = 0 if t < .3 else 1 if t < 1.65 else 2 if t < 3.0 else 3 if t < 4.5 else 4
    done = set(range(act)) if t < 5.6 else set(range(5))
    steps(d, rx0 + 12, ry0 + 44, [("edit", BLUE), ("compile", BAD if 1.65 <= t < 3.0 else BLUE),
                                  ("fix", BLUE), ("compile", GOOD), ("run", GOOD)],
          active=act if t < 5.6 else -1, done=done)
    term = (rx0 + 12, ry0 + 74, rx1 - 12, ry1 - 34)
    terminal(d, term, right_lines(t), size=12, cursor=t < 6.2, t=t)
    text(d, rx0 + 14, ry1 - 13, "Unreal: ue_build.mjs → GAM3BUILD: ok,  ue_game.mjs → GAM3GAME: ok",
         12, MUTED, "sans", "ls")
    return im


FADE = 0.6
_base = None


def scene(t):
    global _base
    if _base is None: _base = content(0.0)
    im = content(t)
    if t > SECONDS - FADE:
        im = Image.blend(im, _base, phase(t, SECONDS - FADE, SECONDS - .05))
    return im


def main():
    run(scene, "build_loop", SECONDS)


if __name__ == "__main__":
    main()
