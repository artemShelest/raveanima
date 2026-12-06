import json
import sys
import time
from importlib.metadata import version


def trace(png_path, svg_path, settings_json):
    import vtracer

    with open(png_path, "rb") as f:
        data = f.read()
    start = time.perf_counter()
    svg = vtracer.convert_bytes(data, vtracer.Config(**json.loads(settings_json)), "png")
    ms = (time.perf_counter() - start) * 1000
    with open(svg_path, "w", encoding="utf-8") as f:
        f.write(svg)
    return {"vtracer": version("vtracer"), "ms": ms}


def render(svg_path, png_path, width, height, background):
    import resvg_py

    with open(svg_path, encoding="utf-8") as f:
        svg = f.read()
    png = resvg_py.svg_to_bytes(svg_string=svg, width=int(width), height=int(height), background=background, skip_system_fonts=True)
    with open(png_path, "wb") as f:
        f.write(bytes(png))
    return {"resvg_py": version("resvg_py")}


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    print(json.dumps({"trace": trace, "render": render}[command](*args)))
