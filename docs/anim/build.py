"""Build every README animation, or only the scenes named on the command line."""
import importlib, os, sys, pathlib
here = pathlib.Path(__file__).parent
sys.path.insert(0, str(here))
names = sys.argv[1:] or sorted(p.stem for p in (here / "scenes").glob("*.py") if not p.stem.startswith("_"))
for name in names:
    importlib.import_module(f"scenes.{name}").main()
