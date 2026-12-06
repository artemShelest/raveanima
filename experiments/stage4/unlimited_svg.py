import hashlib
import json
import os
import re
import resource
import sys
import threading
import time
import urllib.request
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
OLLAMA = "http://127.0.0.1:11434"
OLLAMA_MODEL = "hf.co/markldn/Unlimited-SVG-GGUF:Q8_0"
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
        "scale": SIZE / max(flat.size),
        "padX": round((SIZE - fitted.width) * 0.5),
        "padY": round((SIZE - fitted.height) * 0.5),
        "alphaFlatten": alpha,
    }


def save_output(raw, out_dir):
    (out_dir / "output.txt").write_text(raw, encoding="utf-8")
    match = re.search(r"<svg\b.*?</svg>", raw, re.DOTALL)
    if match:
        (out_dir / "raw.svg").write_text(match.group(), encoding="utf-8")
    return {"svgComplete": bool(match), "chars": len(raw)}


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


def snapshot_revision(model_dir):
    meta = Path(model_dir) / ".cache/huggingface/download/config.json.metadata"
    if not meta.exists():
        raise SystemExit(f"{model_dir} is not an `hf download --local-dir` snapshot (no {meta})")
    revision = meta.read_text().split("\n", 1)[0].strip()
    if revision != REVISION:
        raise SystemExit(f"snapshot revision {revision} is not the reviewed {REVISION}")
    return revision


def run_transformers(model_dir, image_path, out_dir):
    revision = snapshot_revision(model_dir)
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
        "loadMs": round(load_ms), "generateMs": round(generate_ms),
        "inputTokens": tokens.get("input"), "outputTokens": tokens.get("output"),
        "torchPeakAllocatedGiB": round(torch.cuda.max_memory_allocated() / GIB, 2),
        "torchPeakReservedGiB": round(torch.cuda.max_memory_reserved() / GIB, 2),
        **gpu.stop(),
        "peakRssGiB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20, 2),
        **save_output(raw, out_dir),
    }
    code = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(Path(model_dir).glob("*.py"))}
    versions = {
        "model": f"baidu/Unlimited-SVG@{revision}", "torch": torch.__version__, "cuda": torch.version.cuda,
        **{p: version(p) for p in ("transformers", "tokenizers", "safetensors", "pillow")},
    }
    settings = {"prompt": "<image> SVG:", "base_size": SIZE, "image_size": SIZE, "crop_mode": False, "greedy": True, "max_new_tokens": MAX_NEW_TOKENS, "dtype": "bfloat16", "remoteCodeSha256": code}
    return {"prep": prep, "settings": settings, "versions": versions, "stats": stats, "toolMs": round(generate_ms)}


def ollama(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(OLLAMA + path, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=3600) as r:
        return json.loads(r.read())


def ollama_generate(image_b64, keep_alive):
    t0 = time.perf_counter()
    r = ollama("/api/generate", {"model": OLLAMA_MODEL, "prompt": " SVG:", "images": [image_b64], "stream": False, "keep_alive": keep_alive, "options": OLLAMA_OPTIONS})
    return r, (time.perf_counter() - t0) * 1000


def run_ollama(image_path, out_dir):
    import base64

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
    warm, warm_ms = ollama_generate(image_b64, 0)
    if warm["response"] != cold["response"]:
        (out_dir / "output-warm.txt").write_text(warm["response"], encoding="utf-8")
    stats = {
        "coldMs": round(cold_ms), "coldLoadMs": round(cold["load_duration"] / 1e6), "warmMs": round(warm_ms),
        "inputTokens": cold["prompt_eval_count"], "outputTokens": cold["eval_count"],
        "ollamaSizeVramGiB": round(loaded["size_vram"] / GIB, 2), **gpu.stop(),
        "warmIdentical": warm["response"] == cold["response"], "doneReason": cold["done_reason"],
        **save_output(cold["response"], out_dir),
    }
    tag = next(m for m in ollama("/api/tags")["models"] if m["name"] == OLLAMA_MODEL)
    versions = {"ollama": ollama("/api/version")["version"], "model": OLLAMA_MODEL, "digest": tag["digest"], "pillow": version("pillow")}
    settings = {"prompt": " SVG:", "options": OLLAMA_OPTIONS, "details": tag["details"]}
    return {"prep": prep, "settings": settings, "versions": versions, "stats": stats, "toolMs": round(cold_ms)}


if __name__ == "__main__":
    runtime, *args = sys.argv[1:]
    out_dir = Path(args[-1])
    with redirect_stdout(sys.stderr):
        result = run_transformers(*args[:-1], out_dir) if runtime == "transformers" else run_ollama(*args[:-1], out_dir)
    print(json.dumps(result))
