import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { z } from "zod";
import { createEditor, vetSvg, type SvgVetResult } from "@raveanima/core";
import { writeDocument } from "../../packages/headless/src/io.js";
import { renderPng } from "../../packages/headless/src/render.js";
import { identityPrep, sanitizeSvg, type Prep } from "./sanitize.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PYTHON = join(HERE, ".venv/bin/python");
const BACKGROUND = "#ffffff";
const DIFF_THRESHOLD = 32;

const USAGE = `Usage: npx tsx experiments/stage4/geometry.ts [--pipeline vtracer] [--fixture fixtures/cat.png] [--out dir]
  [--vtracer '{"filter_speckle":8}']`;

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
  pipeline: z.enum(["vtracer"]).default("vtracer"),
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

interface PipelineRun {
  prep: Prep;
  settings: Record<string, unknown>;
  versions: Record<string, string>;
  toolMs: number;
}

type Pipeline = (args: Args, ref: Image, rawSvg: string) => PipelineRun;

function python(...args: string[]): Record<string, unknown> {
  if (!existsSync(PYTHON)) throw new Error(`No venv at ${PYTHON}. See experiments/stage4/README.md#setup`);
  return JSON.parse(execFileSync(PYTHON, ["-I", join(HERE, "tools.py"), ...args], { encoding: "utf8" }).trim().split("\n").pop()!);
}

const pipelines: Record<Args["pipeline"], Pipeline> = {
  vtracer: (args, ref, rawSvg) => {
    const settings = { ...VTRACER_DEFAULTS, ...args.vtracer };
    const r = python("trace", resolve(args.fixture), rawSvg, JSON.stringify(settings));
    return { prep: identityPrep(ref.width, ref.height), settings, versions: { vtracer: String(r.vtracer) }, toolMs: Math.round(Number(r.ms)) };
  },
};

function parseCli(argv: string[]): Args {
  const { values } = parseArgs({ args: argv, options: { pipeline: { type: "string" }, fixture: { type: "string" }, out: { type: "string" }, vtracer: { type: "string" } } });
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
  const out = resolve(args.out ?? join(HERE, "out", `${args.pipeline}-${basename(args.fixture, extname(args.fixture))}-${stamp}`));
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
  const metrics: Record<string, unknown> = { pipeline: args.pipeline, fixture: args.fixture, commit: gitCommit(), startedAt: new Date().toISOString(), timingsMs };
  const save = () => writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

  const run = await timed("pipeline", () => pipelines[args.pipeline](args, ref, file("raw.svg")));
  writeFileSync(file("prep.json"), `${JSON.stringify(run.prep, null, 2)}\n`);
  writeFileSync(file("settings.json"), `${JSON.stringify({ settings: run.settings, versions: run.versions }, null, 2)}\n`);
  timingsMs.tool = run.toolMs;
  metrics.versions = run.versions;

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
    editor.execute<{ nodes: number; warnings: string[] }>("import.svg", { svg: sanitized.svg, width: vw * s, x: (W - vw * s) / 2, y: (H - vh * s) / 2 }),
  );
  writeDocument(file("imported.anima"), editor.doc);
  metrics.import = { nodes: imported.nodes, warnings: imported.warnings };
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
