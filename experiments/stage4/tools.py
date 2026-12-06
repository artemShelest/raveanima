import hashlib
import importlib.util
import json
import sys
import time
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

# Rows of packages/agent/test/usvg-prep.test.ts, which builds the same patterns.
PREP_PATTERNS = [
    ("opaque", 1024, 683), ("opaque", 3000, 1700), ("opaque", 601, 1000), ("opaque", 2048, 2048),
    ("opaque", 900, 4000), ("alpha", 700, 900),
]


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


def pattern(kind, width, height):
    from PIL import Image

    data = bytearray(width * height * 4)
    i = 0
    for y in range(height):
        for x in range(width):
            data[i] = (x * 37 + y * 11) & 255
            data[i + 1] = (x * y) & 255
            data[i + 2] = 255 if ((x >> 4) + (y >> 4)) & 1 else 0
            data[i + 3] = (x * 3 + y * 5) & 255 if kind == "alpha" else 255
            i += 4
    image = Image.frombytes("RGBA", (width, height), bytes(data))
    return image if kind == "alpha" else image.convert("RGB")


def prep_golden(*images):
    from PIL import Image

    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("unlimited_svg", Path(__file__).with_name("unlimited_svg.py"))
    usvg = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(usvg)
    rows = []
    with TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        sources = [(str(path), Path(path)) for path in images]
        for kind, width, height in [] if images else PREP_PATTERNS:
            sources.append((f"{kind} {width}x{height}", tmp / f"{kind}-{width}x{height}.png"))
            pattern(kind, width, height).save(sources[-1][1])
        for name, path in sources:
            prep = usvg.prepare(path, tmp / "out.png")
            with Image.open(tmp / "out.png") as prepared:
                rgb = prepared.convert("RGB").tobytes()
            rows.append({"input": name, "sha256": hashlib.sha256(rgb).hexdigest(), "prep": prep})
    return {"pillow": version("pillow"), "rows": rows}


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    print(json.dumps({"trace": trace, "render": render, "prep-golden": prep_golden}[command](*args)))
