import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { z } from "zod";
import { createEditor, vetSvg, type GroupNode, type SvgVetResult } from "@raveanima/core";
import { writeDocument } from "../../packages/headless/src/io.js";
import { renderPng } from "../../packages/headless/src/render.js";
import { identityPrep, Prep, sanitizeSvg } from "./sanitize.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PYTHON = join(HERE, ".venv/bin/python");
const BACKGROUND = "#ffffff";
const DIFF_THRESHOLD = 32;

const USAGE = `Usage: npx tsx experiments/stage4/geometry.ts [--pipeline vtracer|unlimited-svg] [--fixture fixtures/cat.png] [--out dir]
  [--vtracer '{"filter_speckle":8}'] [--runtime transformers|ollama] [--usvg-python path] [--usvg-model snapshot-dir]`;

const VTRACER_DEFAULTS = {
  clustering: "color-cluster",
  hierarchical: "stacked",
  mode: "spline",
  filter_speckle: 4,
  color_precision: 6,
  layer_difference: 16,
  corner_threshold: 60,
  length_threshold: 4,
  max_iterations: 10,
  splice_threshold: 45,
  path_precision: 2,
};

const Args = z.object({
  pipeline: z.enum(["vtracer", "unlimited-svg"]).default("vtracer"),
  runtime: z.enum(["transformers", "ollama"]).default("transformers"),
  "usvg-python": z.string().default(process.env.USVG_PYTHON ?? join(HERE, ".venv-usvg/bin/python")),
  "usvg-model": z.string().optional().transform((v) => v ?? process.env.USVG_MODEL),
  fixture: z.string().default(join(HERE, "fixtures/cat.png")),
  out: z.string().optional(),
  vtracer: z.string().default("{}").transform((s, ctx) => {
    try {
      return z.record(z.string(), z.unknown()).parse(JSON.parse(s));
    } catch {
      ctx.addIssue({ code: "custom", message: "must be a JSON object" });
      return z.NEVER;
    }
  }),
});
type Args = z.infer<typeof Args>;

const PipelineRun = z.object({
  prep: Prep,
  settings: z.record(z.string(), z.unknown()),
  versions: z.record(z.string(), z.string()),
  toolMs: z.number(),
  stats: z.record(z.string(), z.unknown()).optional(),
  complete: z.boolean().default(true),
});
type PipelineRun = z.infer<typeof PipelineRun>;

type Pipeline = (args: Args, ref: Image, out: string) => PipelineRun;

function runPython(exe: string, script: string, args: string[]): Record<string, unknown> {
  if (!existsSync(exe)) throw new Error(`No Python at ${exe}. See experiments/stage4/README.md#setup`);
  return JSON.parse(execFileSync(exe, ["-I", join(HERE, script), ...args], { encoding: "utf8" }).trim().split("\n").pop()!);
}

const python = (...args: string[]) => runPython(PYTHON, "tools.py", args);

const pipelines: Record<Args["pipeline"], Pipeline> = {
  vtracer: (args, ref, out) => {
    const settings = { ...VTRACER_DEFAULTS, ...args.vtracer };
    const r = python("trace", resolve(args.fixture), join(out, "raw.svg"), JSON.stringify(settings));
    return { prep: identityPrep(ref.width, ref.height), settings, versions: { vtracer: String(r.vtracer) }, toolMs: Math.round(Number(r.ms)), complete: true };
  },
  "unlimited-svg": (args, _ref, out) => {
    const model = args["usvg-model"];
    if (args.runtime === "transformers" && !model) throw new Error("--usvg-model (or USVG_MODEL) must name the model snapshot");
    const runtimeArgs = args.runtime === "transformers" ? [resolve(model!)] : [];
    const r = runPython(args["usvg-python"], "unlimited_svg.py", [args.runtime, ...runtimeArgs, resolve(args.fixture), out]);
    const res = PipelineRun.safeParse(r);
    if (!res.success) throw new Error(`unlimited_svg.py returned an unexpected result: ${res.error.message}`);
    return res.data;
  },
};

function parseCli(argv: string[]): Args {
  const { values } = parseArgs({ args: argv, options: Object.fromEntries(["pipeline", "runtime", "fixture", "out", "vtracer", "usvg-python", "usvg-model"].map((k) => [k, { type: "string" as const }])) });
  const res = Args.safeParse(values);
  if (!res.success) throw new Error(`${res.error.issues.map((i) => `--${i.path.join(".")}: ${i.message}`).join("; ")}\n${USAGE}`);
  return res.data;
}

function gitCommit(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: HERE, encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

function pixels(img: Image, w: number, h: number): Uint8ClampedArray {
  const ctx = createCanvas(w, h).getContext("2d");
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

function diff(a: Uint8ClampedArray, b: Uint8ClampedArray): { meanAbsDiff: number; pctDiffering: number } {
  let sum = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = [0, 1, 2].map((c) => Math.abs(a[i + c]! - b[i + c]!));
    sum += d[0]! + d[1]! + d[2]!;
    if (Math.max(...d) > DIFF_THRESHOLD) differing++;
  }
  const n = a.length / 4;
  return { meanAbsDiff: +(sum / (3 * n)).toFixed(3), pctDiffering: +((100 * differing) / n).toFixed(3) };
}

function compareSheet(panels: [string, Image][], w: number, h: number): Buffer {
  const pad = 16;
  const label = 32;
  const canvas = createCanvas(panels.length * (w + pad) + pad, h + label + pad);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e8e8e8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  panels.forEach(([text, img], i) => {
    const x = pad + i * (w + pad);
    ctx.drawImage(img, x, label, w, h);
    ctx.fillStyle = "#222";
    ctx.font = "20px sans-serif";
    ctx.fillText(text, x, 24);
  });
  return canvas.toBuffer("image/png");
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = args.pipeline === "unlimited-svg" ? `${args.pipeline}-${args.runtime}` : args.pipeline;
  const out = resolve(args.out ?? join(HERE, "out", `${name}-${basename(args.fixture, extname(args.fixture))}-${stamp}`));
  if (existsSync(out) && readdirSync(out).length) throw new Error(`--out ${out} is not empty`);
  mkdirSync(out, { recursive: true });
  const file = (name: string) => join(out, name);
  const ref = await loadImage(readFileSync(args.fixture));
  const { width: W, height: H } = ref;
  const timingsMs: Record<string, number> = {};
  const timed = async <T>(stage: string, fn: () => T | Promise<T>): Promise<T> => {
    const t0 = performance.now();
    const r = await fn();
    timingsMs[stage] = Math.round(performance.now() - t0);
    return r;
  };
  const metrics: Record<string, unknown> = { pipeline: name, fixture: args.fixture, commit: gitCommit(), startedAt: new Date().toISOString(), timingsMs };
  const save = () => writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

  const run = await timed("pipeline", () => pipelines[args.pipeline](args, ref, out));
  writeFileSync(file("prep.json"), `${JSON.stringify(run.prep, null, 2)}\n`);
  writeFileSync(file("settings.json"), `${JSON.stringify({ settings: run.settings, versions: run.versions }, null, 2)}\n`);
  timingsMs.tool = run.toolMs;
  metrics.versions = run.versions;
  metrics.stats = run.stats;
  if (!run.complete || !existsSync(file("raw.svg"))) {
    save();
    throw new Error("no complete, untruncated <svg> in the model output, see output.txt");
  }

  const raw = readFileSync(file("raw.svg"), "utf8");
  const rawVet: SvgVetResult = await timed("vet", () => vetSvg(raw));
  metrics.rawVet = rawVet;
  if (!rawVet.ok) {
    save();
    throw new Error(`raw.svg rejected: ${rawVet.errors.join("; ")}`);
  }
  const sanitized = await timed("sanitize", () => sanitizeSvg(raw, run.prep));
  writeFileSync(file("sanitized.svg"), sanitized.svg);
  const vet = vetSvg(sanitized.svg);
  metrics.sanitizedVet = vet;
  if (!vet.ok) {
    save();
    throw new Error(`sanitized.svg rejected: ${vet.errors.join("; ")}`);
  }

  const rendered = await timed("svgRender", () => python("render", file("sanitized.svg"), file("svg-render.png"), String(W), String(H), BACKGROUND));
  metrics.versions = { ...run.versions, resvg_py: String(rendered.resvg_py) };

  const editor = createEditor();
  editor.execute("doc.new", { name: basename(args.fixture), width: W, height: H, background: BACKGROUND });
  const [, , vw, vh] = sanitized.viewBox;
  const s = Math.min(W / vw, H / vh);
  const imported = await timed("import", () =>
    editor.execute<{ id: string; nodes: number; warnings: string[] }>("import.svg", { svg: sanitized.svg, width: vw * s, x: (W - vw * s) / 2, y: (H - vh * s) / 2 }),
  );
  writeDocument(file("imported.anima"), editor.doc);
  const hierarchy = (editor.doc.nodes[imported.id] as GroupNode).children.map((id) => {
    const n = editor.doc.nodes[id]!;
    return { name: n.name, type: n.type, children: n.type === "group" ? n.children.length : 0 };
  });
  metrics.import = { nodes: imported.nodes, warnings: imported.warnings, hierarchy };
  writeFileSync(file("import-render.png"), await timed("importRender", () => renderPng(editor.doc)));

  const [svgImg, importImg] = await Promise.all([loadImage(file("svg-render.png")), loadImage(file("import-render.png"))]);
  const [a, b, c] = [ref, svgImg, importImg].map((img) => pixels(img, W, H));
  metrics.fidelity = {
    threshold: DIFF_THRESHOLD,
    referenceVsSvgRender: diff(a!, b!),
    svgRenderVsImportRender: diff(b!, c!),
    referenceVsImportRender: diff(a!, c!),
  };
  writeFileSync(file("compare.png"), compareSheet([["reference", ref], ["svg render (resvg)", svgImg], ["import render (RaveAnima)", importImg]], W, H));
  save();
  process.stdout.write(`${JSON.stringify({ out, timingsMs, fidelity: metrics.fidelity, warnings: imported.warnings.length })}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`stage4: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
