import hashlib
import json
import os
import re
import resource
import sys
import threading
import time
from http.client import HTTPConnection
from contextlib import redirect_stdout
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageOps

# Upstream settings: baidu/Unlimited-SVG infer_hf.py at GitHub commit 7dca319d1a34bf09476d76dbb88163508fcc9793.
REVISION = "b639846504cd82058351bd2db65da17c4a848b6c"
SIZE = 2048
PAD_COLOR = (127, 127, 127)
MAX_NEW_TOKENS = 30000
# Reviewed remote code, its auto_map and the weights at REVISION; trust_remote_code runs the .py files.
SNAPSHOT_SHA256 = {
    "config.json": "3e2add1fd92fdb163f02be3af1ae9b765f3e1bf3cd018ea0b6fbce9207ca3f7f",
    "configuration_deepseek_v2.py": "6ab21f29a4722e26fa28c8e0d4277591689a598df17cf6c712330e8f62b3fc7c",
    "conversation.py": "ec7b6ce89bcda643de1f43269ffa66a7b2e65dc3ed30e427958f776546b4ba03",
    "deepencoder.py": "0ae2fb6d1e5ae8cf100fc32f854830acd08c821a0a1f23a94a76588c222ddcf2",
    "modeling_deepseekv2.py": "fb290a754c1d7723114597a1b8f3401f5c10e07e0d8cfe590a91b707dd576597",
    "modeling_unlimitedsvg.py": "70441ac5ab818a2f0f20b310f82b928939e26dc32d0d2c3a4d1a7c1b8b3f2911",
    "model-00001-of-000001.safetensors": "50b172bc0f6537cb5c941f3fd0e449e0a96758f2dafde79d42799c648f818cdc",
}
OLLAMA_MODELS = {
    "markldn": ("hf.co/markldn/Unlimited-SVG-GGUF:Q8_0", "4aacb3b4277c92d0eb9ba5e1fe13f76b6989f54cbdf281c1a9aa5d4491469444"),
    "pragmaticl": ("hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0", "0a23981b32bedc7f47497bd835c8d6a5f0c6cc3d3a56d030aa2aa14783631a05"),
}
OLLAMA_PORT = 11434
OLLAMA_MODEL, OLLAMA_DIGEST = OLLAMA_MODELS["markldn"]
OLLAMA_OPTIONS = {"temperature": 0, "num_ctx": 32768, "num_predict": MAX_NEW_TOKENS, "seed": 0}
GIB = 2**30


def flatten_alpha(image):
    if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
        return image.convert("RGB"), None
    rgba = image.convert("RGBA")
    white = Image.new("RGB", rgba.size, (255, 255, 255))
    white.paste(rgba, mask=rgba.getchannel("A"))
    return white, "#ffffff"


def prepare(image_path, out_png):
    with Image.open(image_path) as image:
        flat, alpha = flatten_alpha(ImageOps.exif_transpose(image))
    # pad() of an already contained image is pixel-identical to upstream's pad(), and exposes the fitted size.
    fitted = ImageOps.contain(flat, (SIZE, SIZE), method=Image.Resampling.BICUBIC)
    ImageOps.pad(fitted, (SIZE, SIZE), method=Image.Resampling.BICUBIC, color=PAD_COLOR).save(out_png)
    return {
        "source": {"width": flat.width, "height": flat.height},
        "processed": {"width": SIZE, "height": SIZE},
        "fitted": {"width": fitted.width, "height": fitted.height},
        "padX": round((SIZE - fitted.width) * 0.5),
        "padY": round((SIZE - fitted.height) * 0.5),
        "alphaFlatten": alpha,
    }


def save_output(raw, truncated, out_dir):
    (out_dir / "output.txt").write_text(raw, encoding="utf-8")
    match = None if truncated else re.search(r"<svg\b.*?</svg>", raw, re.DOTALL)
    if match:
        (out_dir / "raw.svg").write_text(match.group(), encoding="utf-8")
    return {"truncated": truncated, "svgComplete": bool(match), "chars": len(raw)}


class GpuPeak:
    def __init__(self):
        import pynvml

        pynvml.nvmlInit()
        handle = pynvml.nvmlDeviceGetHandleByIndex(0)
        self.used = lambda: pynvml.nvmlDeviceGetMemoryInfo(handle).used
        self.device = pynvml.nvmlDeviceGetName(handle)
        self.baseline = self.peak = self.used()
        self.done = threading.Event()
        self.thread = threading.Thread(target=self.sample, daemon=True)
        self.thread.start()

    def sample(self):
        while not self.done.wait(0.1):
            self.peak = max(self.peak, self.used())

    def stop(self):
        self.done.set()
        self.thread.join()
        return {"gpu": self.device, "deviceBaselineGiB": round(self.baseline / GIB, 2), "devicePeakAboveBaselineGiB": round((self.peak - self.baseline) / GIB, 2)}


def verify_snapshot(model_dir):
    for name, expected in SNAPSHOT_SHA256.items():
        path = Path(model_dir) / name
        with open(path, "rb") if path.is_file() else open(os.devnull, "rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise SystemExit(f"{path} is missing or not the reviewed revision {REVISION}")


def run_transformers(model_dir, image_path, out_dir):
    t = time.perf_counter()
    verify_snapshot(model_dir)
    verify_ms = (time.perf_counter() - t) * 1000
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HOME=str(out_dir / "hf_home"))
    gpu = GpuPeak()
    import torch
    from safetensors import safe_open
    from safetensors.torch import load_file
    from transformers import AutoModel, AutoTokenizer

    t0 = time.perf_counter()
    tokenizer = AutoTokenizer.from_pretrained(model_dir, trust_remote_code=True)
    options = {"low_cpu_mem_usage": True}
    weights = list(Path(model_dir).glob("model*.safetensors"))
    if len(weights) == 1:
        with safe_open(weights[0], framework="pt", device="cpu") as shard:
            metadata = shard.metadata()
        if metadata is None:
            options = {"low_cpu_mem_usage": False, "state_dict": load_file(weights[0])}
    model = AutoModel.from_pretrained(
        model_dir, trust_remote_code=True, use_safetensors=True,
        torch_dtype=torch.bfloat16, attn_implementation="eager", **options,
    ).eval().cuda()
    torch.cuda.synchronize()
    load_ms = (time.perf_counter() - t0) * 1000

    original_generate = model.generate
    tokens = {}

    def generate(*args, **kwargs):
        kwargs.pop("temperature", None)
        kwargs.update(max_new_tokens=MAX_NEW_TOKENS, no_repeat_ngram_size=0, do_sample=False, repetition_penalty=1)
        out = original_generate(*args, **kwargs)
        tokens.update(input=args[0].shape[1], output=out.shape[1] - args[0].shape[1])
        return out

    model.generate = generate
    prepared = out_dir / f"input-{SIZE}.png"
    prep = prepare(image_path, prepared)
    t1 = time.perf_counter()
    with TemporaryDirectory() as tmp, torch.inference_mode():
        raw = model.infer(
            tokenizer, prompt="<image> SVG:", image_file=str(prepared), output_path=tmp,
            base_size=SIZE, image_size=SIZE, crop_mode=False, eval_mode=True,
        )
    torch.cuda.synchronize()
    generate_ms = (time.perf_counter() - t1) * 1000
    stats = {
        "verifyMs": round(verify_ms), "loadMs": round(load_ms), "generateMs": round(generate_ms),
        "inputTokens": tokens.get("input"), "outputTokens": tokens.get("output"),
        "torchPeakAllocatedGiB": round(torch.cuda.max_memory_allocated() / GIB, 2),
        "torchPeakReservedGiB": round(torch.cuda.max_memory_reserved() / GIB, 2),
        **gpu.stop(),
        "peakRssGiB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20, 2),
        **save_output(raw, tokens.get("output", 0) >= MAX_NEW_TOKENS, out_dir),
    }
    versions = {
        "model": f"baidu/Unlimited-SVG@{REVISION}", "torch": torch.__version__, "cuda": torch.version.cuda,
        **{p: version(p) for p in ("transformers", "tokenizers", "safetensors", "pillow")},
    }
    settings = {"prompt": "<image> SVG:", "base_size": SIZE, "image_size": SIZE, "crop_mode": False, "greedy": True, "max_new_tokens": MAX_NEW_TOKENS, "dtype": "bfloat16", "snapshotSha256": SNAPSHOT_SHA256}
    return {"prep": prep, "settings": settings, "versions": versions, "stats": stats, "toolMs": round(generate_ms), "complete": stats["svgComplete"]}


def ollama(path, body=None):
    conn = HTTPConnection("127.0.0.1", OLLAMA_PORT, timeout=3600)
    try:
        if body is None:
            conn.request("GET", path)
        else:
            conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
        r = conn.getresponse()
        data = r.read()
        if r.status != 200:
            raise SystemExit(f"Ollama {path}: HTTP {r.status} {data[:500]!r}")
        return json.loads(data)
    finally:
        conn.close()


def runner_peak_rss_gib():
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            argv = (proc / "cmdline").read_bytes().split(b"\0")
            if argv[0].endswith(b"/llama-server") or argv[1:2] == [b"runner"]:
                kib = next(line.split()[1] for line in (proc / "status").read_text().splitlines() if line.startswith("VmHWM:"))
                return round(int(kib) / 2**20, 2)
        except (OSError, StopIteration):
            continue
    return None


def ollama_generate(image_b64, keep_alive):
    t0 = time.perf_counter()
    r = ollama("/api/generate", {"model": OLLAMA_MODEL, "prompt": " SVG:", "images": [image_b64], "stream": False, "keep_alive": keep_alive, "options": OLLAMA_OPTIONS})
    return r, (time.perf_counter() - t0) * 1000


def run_ollama(port, model, image_path, out_dir):
    import base64

    global OLLAMA_PORT, OLLAMA_MODEL, OLLAMA_DIGEST
    if not port.isascii() or not port.isdigit() or not 0 < int(port) < 65536 or model not in OLLAMA_MODELS:
        raise SystemExit(f"bad Ollama port {port!r} or model {model!r} (one of {', '.join(OLLAMA_MODELS)})")
    OLLAMA_PORT = int(port)
    OLLAMA_MODEL, OLLAMA_DIGEST = OLLAMA_MODELS[model]

    tag = next((m for m in ollama("/api/tags")["models"] if m["name"] == OLLAMA_MODEL), None)
    if tag is None or tag["digest"] != OLLAMA_DIGEST:
        raise SystemExit(f"{OLLAMA_MODEL} is missing or not digest {OLLAMA_DIGEST}")
    prepared = out_dir / f"input-{SIZE}.png"
    prep = prepare(image_path, prepared)
    image_b64 = base64.b64encode(prepared.read_bytes()).decode()
    ollama("/api/generate", {"model": OLLAMA_MODEL, "keep_alive": 0})
    deadline = time.time() + 60
    while any(m["name"] == OLLAMA_MODEL for m in ollama("/api/ps")["models"]):
        if time.time() > deadline:
            raise SystemExit(f"{OLLAMA_MODEL} did not unload")
        time.sleep(0.5)
    gpu = GpuPeak()
    cold, cold_ms = ollama_generate(image_b64, "5m")
    loaded = next(m for m in ollama("/api/ps")["models"] if m["name"] == OLLAMA_MODEL)
    runner_rss = runner_peak_rss_gib()
    warm, warm_ms = ollama_generate(image_b64, 0)
    if warm["response"] != cold["response"]:
        (out_dir / "output-warm.txt").write_text(warm["response"], encoding="utf-8")
    stats = {
        "coldMs": round(cold_ms), "coldLoadMs": round(cold["load_duration"] / 1e6), "warmMs": round(warm_ms),
        "inputTokens": cold["prompt_eval_count"], "outputTokens": cold["eval_count"],
        "ollamaSizeVramGiB": round(loaded["size_vram"] / GIB, 2), **gpu.stop(), "runnerPeakRssGiB": runner_rss,
        "warmIdentical": warm["response"] == cold["response"], "doneReason": cold["done_reason"],
        **save_output(cold["response"], cold["done_reason"] == "length", out_dir),
    }
    versions = {"ollama": ollama("/api/version")["version"], "model": OLLAMA_MODEL, "digest": tag["digest"], "pillow": version("pillow")}
    settings = {"prompt": " SVG:", "options": OLLAMA_OPTIONS, "details": tag["details"]}
    return {"prep": prep, "settings": settings, "versions": versions, "stats": stats, "toolMs": round(cold_ms), "complete": stats["svgComplete"]}


if __name__ == "__main__":
    runtime, *args = sys.argv[1:]
    out_dir = Path(args[-1])
    with redirect_stdout(sys.stderr):
        result = run_transformers(*args[:-1], out_dir) if runtime == "transformers" else run_ollama(*args[:-1], out_dir)
    print(json.dumps(result))
