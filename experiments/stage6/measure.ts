// Stage 6, step 3: sizes and per-player fidelity against RaveAnima's own render. Writes out/results.json and
// out/results.md (copied with players.json to results/), plus contact sheets. npx tsx experiments/stage6/measure.ts
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { diff, pixels, type Fidelity } from "../stage4/fidelity.js";
import { HERE, OUT } from "./scenes.js";

const RESULTS = join(HERE, "results");

const PLAYERS = ["skottie", "lottie-web", "dotlottie", "smil-flipbook", "html-embed"] as const;
const SIZED = [
  ["anima (saved)", "scene.anima"],
  ["anima (minified)", "scene.min.anima"],
  ["Lottie JSON", "lottie.json"],
  ["dotLottie, every clip", "scene.lottie"],
  ["HTML embed", "embed.html"],
  ["SVG, one frame", "static.svg"],
  ["SMIL flipbook SVG", "flipbook.svg"],
  ["boil keys for Lottie (estimate)", "boil-bake.json"],
  ["MP4 (H.264 crf 18)", "video.mp4"],
  ["WebM (VP9 crf 30, alpha)", "video.webm"],
] as const;
// Containers that are already compressed: transport compression is not applied to them.
const PACKED = new Set(["scene.lottie", "video.mp4", "video.webm"]);

interface Manifest {
  id: string;
  width: number;
  height: number;
  fps: number;
  samples: number[];
  style: { cadence: number; tone: string; boil: number };
}

interface Size {
  raw: number;
  gzip: number | null;
  brotli: number | null;
}

function size(file: string): Size | null {
  if (!existsSync(file)) return null;
  if (PACKED.has(file.split("/").pop()!)) return { raw: statSync(file).size, gzip: null, brotli: null };
  const data = readFileSync(file);
  return {
    raw: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
    brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }).length,
  };
}

async function frame(file: string, w: number, h: number): Promise<Uint8ClampedArray | null> {
  return existsSync(file) ? pixels(await loadImage(file), w, h) : null;
}

const mean = (xs: number[]) => +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3);

async function fidelity(m: Manifest) {
  const dir = join(OUT, m.id);
  type Row = { perFrame: Record<number, Fidelity>; mean: Fidelity; worst: Fidelity; vsUnboiled?: Fidelity; heldFrames?: Fidelity };
  const rows: Record<string, Row | null> = {};
  const unboiled = existsSync(join(dir, "ref-noboil"));
  // Frames inside a hold, against the unboiled render when the scene boils: the player side of holdSignal.
  const held = m.style.cadence > 1 ? m.samples.filter((f) => f % m.style.cadence !== 0) : [];
  const avg = (xs: Fidelity[]): Fidelity => ({ meanAbsDiff: mean(xs.map((x) => x.meanAbsDiff)), pctDiffering: mean(xs.map((x) => x.pctDiffering)) });
  for (const p of PLAYERS) {
    const perFrame: Record<number, Fidelity> = {};
    const vsPlain: Fidelity[] = [];
    const heldDiffs: Fidelity[] = [];
    for (const f of m.samples) {
      const ref = await frame(join(dir, "ref", `f${f}.png`), m.width, m.height);
      const got = await frame(join(dir, p, `f${f}.png`), m.width, m.height);
      if (!ref || !got) continue;
      perFrame[f] = diff(ref, got);
      const plain = unboiled ? await frame(join(dir, "ref-noboil", `f${f}.png`), m.width, m.height) : null;
      if (plain) vsPlain.push(diff(plain, got));
      if (held.includes(f)) heldDiffs.push(plain ? diff(plain, got) : perFrame[f]!);
    }
    const all = Object.values(perFrame);
    if (!all.length) {
      rows[p] = null;
      continue;
    }
    const worst = { meanAbsDiff: Math.max(...all.map((x) => x.meanAbsDiff)), pctDiffering: Math.max(...all.map((x) => x.pctDiffering)) };
    rows[p] = { perFrame, mean: avg(all), worst, ...(vsPlain.length ? { vsUnboiled: avg(vsPlain) } : {}), ...(heldDiffs.length ? { heldFrames: avg(heldDiffs) } : {}) };
  }
  return { rows, holdSignal: await holdSignal(m) };
}

// Unboiled render on the scene's cadence vs smooth, at frames inside a hold: what a player ignoring the holds would score.
async function holdSignal(m: Manifest): Promise<Fidelity | null> {
  const dir = join(OUT, m.id);
  if (!existsSync(join(dir, "ref-smooth"))) return null;
  const held = existsSync(join(dir, "ref-noboil")) ? "ref-noboil" : "ref";
  const ds: Fidelity[] = [];
  for (const f of m.samples.filter((f) => f % m.style.cadence !== 0))
    ds.push(diff((await frame(join(dir, held, `f${f}.png`), m.width, m.height))!, (await frame(join(dir, "ref-smooth", `f${f}.png`), m.width, m.height))!));
  return { meanAbsDiff: mean(ds.map((x) => x.meanAbsDiff)), pctDiffering: mean(ds.map((x) => x.pctDiffering)) };
}

// dotlottie-web: each clip of the .lottie, loaded by id, against the same clip's Lottie JSON (players.mjs dotLottieClips).
async function dotLottieClips(m: Manifest, clips: Record<string, { loaded: string; samples: number[] }>) {
  const dir = join(OUT, m.id);
  const out: Record<string, { loaded: string; mean: number; worst: number }> = {};
  for (const [clip, { loaded, samples }] of Object.entries(clips)) {
    const ds: number[] = [];
    for (const f of samples) {
      const packed = await frame(join(dir, "dotlottie-clip", clip, `f${f}.png`), m.width, m.height);
      const alone = await frame(join(dir, "dotlottie-json", clip, `f${f}.png`), m.width, m.height);
      if (packed && alone) ds.push(diff(alone, packed).meanAbsDiff);
    }
    if (ds.length) out[clip] = { loaded, mean: mean(ds), worst: Math.max(...ds) };
  }
  return out;
}

const SHEET_W = 300;

async function sheet(m: Manifest, f: number): Promise<Buffer> {
  const dir = join(OUT, m.id);
  const panels = [["RaveAnima", join(dir, "ref", `f${f}.png`)], ...PLAYERS.map((p) => [p, join(dir, p, `f${f}.png`)])].filter(([, file]) => existsSync(file!));
  const h = Math.round((SHEET_W * m.height) / m.width);
  const pad = 8;
  const label = 22;
  const canvas = createCanvas(panels.length * (SHEET_W + pad) + pad, h + label + pad);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e8e8e8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, [name, file]] of panels.entries()) {
    const x = pad + i * (SHEET_W + pad);
    ctx.drawImage(await loadImage(file!), x, label, SHEET_W, h);
    ctx.fillStyle = "#222";
    ctx.font = "15px sans-serif";
    ctx.fillText(`${name}  ${m.id} f${f}`, x, 16);
  }
  return canvas.toBuffer("image/jpeg", 82);
}

const kb = (n: number | null | undefined) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e3).toFixed(1)} KB`);

async function main() {
  const ids = JSON.parse(readFileSync(join(OUT, "scenes.json"), "utf8")) as string[];
  const results: Record<string, unknown> = {};
  const md: string[] = ["## Sizes (raw / gzip -9 / brotli 11)", "", `| Format | ${ids.join(" | ")} |`, `| --- | ${ids.map(() => "---").join(" | ")} |`];
  const sizes: Record<string, Record<string, Size | null>> = {};
  const fid: Record<string, Awaited<ReturnType<typeof fidelity>>> = {};
  const manifests: Record<string, Manifest> = {};
  for (const id of ids) {
    const m = JSON.parse(readFileSync(join(OUT, id, "manifest.json"), "utf8")) as Manifest;
    manifests[id] = m;
    sizes[id] = Object.fromEntries(SIZED.map(([name, file]) => [name, size(join(OUT, id, file))]));
    fid[id] = await fidelity(m);
    writeFileSync(join(OUT, id, "sheet.jpg"), await sheet(m, m.samples[Math.min(5, m.samples.length - 1)]!));
    results[id] = { manifest: m, sizes: sizes[id], fidelity: fid[id] };
  }
  for (const [name] of SIZED) {
    const cells = ids.map((id) => {
      const s = sizes[id]![name];
      return s ? (s.gzip == null ? kb(s.raw) : `${kb(s.raw)} / ${kb(s.gzip)} / ${kb(s.brotli)}`) : "–";
    });
    md.push(`| ${name} | ${cells.join(" | ")} |`);
  }
  const cell = (x: Fidelity | null | undefined) => (x ? `${x.meanAbsDiff} / ${x.pctDiffering} %` : "–");
  type Pick = (r: NonNullable<Awaited<ReturnType<typeof fidelity>>["rows"][string]>) => Fidelity | undefined;
  const table = (title: string, pick: Pick) => {
    md.push("", title, "", `| Player | ${ids.join(" | ")} |`, `| --- | ${ids.map(() => "---").join(" | ")} |`);
    for (const p of PLAYERS) md.push(`| ${p} | ${ids.map((id) => cell(fid[id]!.rows[p] && pick(fid[id]!.rows[p]!))).join(" | ")} |`);
  };
  md.push("", "## Fidelity vs RaveAnima (mean abs diff /255, % pixels > 32)");
  table("Mean over the sampled frames:", (r) => r.mean);
  table("Worst sampled frame (each column its own maximum):", (r) => r.worst);
  table("Against the unboiled reference, all sampled frames (boil scenes only):", (r) => r.vsUnboiled);
  table("Frames inside a hold only (f % cadence != 0), against the unboiled reference when the scene boils:", (r) => r.heldFrames);
  md.push(`| control: smooth render at those frames | ${ids.map((id) => cell(fid[id]!.holdSignal)).join(" | ")} |`);
  const players = JSON.parse(readFileSync(join(OUT, "players.json"), "utf8")) as {
    dotLottie?: Record<string, { valid: boolean; version: string; initial: string; opensWith: string; frames: Record<string, number>; clips: Record<string, { loaded: string; samples: number[] }> }>;
  };
  md.push("", "## dotLottie export (dotlottie-js reader, dotlottie-web)", "", "| Scene | valid | version | initial | opens with | clip: loads as, mean / worst diff vs its Lottie JSON |", "| --- | --- | --- | --- | --- | --- |");
  for (const id of ids) {
    const d = players.dotLottie?.[id];
    if (!d) continue;
    const clips = await dotLottieClips(manifests[id]!, d.clips);
    results[id] = { ...(results[id] as object), dotLottieClips: clips };
    const cells = Object.entries(clips).map(([c, r]) => `${c}: ${r.loaded}, ${r.mean} / ${r.worst}`);
    md.push(`| ${id} | ${d.valid} | ${d.version} | ${d.initial} | ${d.opensWith} | ${cells.join("; ") || `${Object.keys(d.frames).length} clip`} |`);
  }
  md.push("", "## Per frame (mean abs diff)", "");
  for (const id of ids) {
    const m = manifests[id]!;
    md.push(`### ${id}`, "", `| Player | ${m.samples.map((f) => `f${f}`).join(" | ")} |`, `| --- | ${m.samples.map(() => "---").join(" | ")} |`);
    for (const p of PLAYERS) md.push(`| ${p} | ${m.samples.map((f) => fid[id]!.rows[p]?.perFrame[f]?.meanAbsDiff ?? "–").join(" | ")} |`);
    md.push("");
  }
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
  writeFileSync(join(OUT, "results.md"), md.join("\n") + "\n");
  // Small committed copies, so the report's numbers can be inspected without a run.
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(join(RESULTS, "results.md"), md.join("\n") + "\n");
  copyFileSync(join(OUT, "players.json"), join(RESULTS, "players.json"));
  console.log(md.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
