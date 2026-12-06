import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { loadImage } from "@napi-rs/canvas";
import { z } from "zod";
import { diffScenes, expandScope, OllamaClient, runStep, StepError, systemPrompt, type SceneDiff, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import { clone, createEditor, nodeBounds, type AnimaDocument, type Bounds, type Editor } from "@raveanima/core";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { renderContactSheet } from "../../packages/headless/src/render.js";
import { previewBase64 } from "../stage0/evidence.js";
import { attemptSummary, gitCommit, modelDigest, tree } from "./direct.js";
import { compareSheet, diff, pixels } from "./fidelity.js";
import { pixelDiff, rasterize } from "./sheet.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(HERE, "../..");
const CLI = join(ROOT, "packages/headless/dist/anima.js");
const PYTHON = join(HERE, ".venv/bin/python");

export const MOTION = [
  { id: "tail", prompt: "Animate the cat's tail wagging." },
  { id: "walk", prompt: "Make the cat walk." },
  { id: "slower", prompt: "Make the tail wag slower." },
] as const;

const MOVE_DEGREES = 20;
const DIFF_THRESHOLD = 32;
// Stroke half-width plus antialiasing around a part's geometric bounds, as in smoke.ts.
const REGION_PAD = 6;
const SHEET_FRAMES = 9;

const USAGE = `Usage: npx tsx experiments/stage4/accept.ts --doc file.anima [--out dir] [--model gemma4:31b-it-q4_K_M] [--think]
  [--attempts 3] [--ollama http://127.0.0.1:11434] [--temperature 0] [--seed 42] [--num-ctx 16384] [--num-predict 8192]`;

const Args = z.object({
  doc: z.string({ error: "is required" }).min(1, "is required"),
  out: z.string().optional(),
  model: z.string().default("gemma4:31b-it-q4_K_M"),
  think: z.boolean().default(false),
  attempts: z.coerce.number().int().min(1).default(3),
  ollama: z.string().default("http://127.0.0.1:11434"),
  temperature: z.coerce.number().min(0).default(0),
  seed: z.coerce.number().int().default(42),
  "num-ctx": z.coerce.number().int().positive().default(16384),
  "num-predict": z.coerce.number().int().positive().default(8192),
});
type Args = z.infer<typeof Args>;

interface Parts {
  tail?: string;
  head?: string;
  legs: string[];
}

function parseCli(argv: string[]): Args {
  const options = Object.fromEntries(["doc", "out", "model", "attempts", "ollama", "temperature", "seed", "num-ctx", "num-predict"].map((k) => [k, { type: "string" as const }]));
  const { values } = parseArgs({ args: argv, options: { ...options, think: { type: "boolean" } } });
  const res = Args.safeParse(values);
  if (!res.success) throw new Error(`${res.error.issues.map((i) => `--${i.path.join(".")}: ${i.message}`).join("; ")}\n${USAGE}`);
  return res.data;
}

const ancestors = (doc: AnimaDocument, id: string): string[] => {
  const p = doc.nodes[id]?.parent;
  return p ? [p, ...ancestors(doc, p)] : [];
};

// Outermost drawn nodes whose name matches: a "Head" group, not the "Head Shape" inside it. Recognition can leave
// imported groups empty, so those are skipped.
function outermost(doc: AnimaDocument, word: RegExp): string[] {
  const hits = Object.values(doc.nodes).filter((n) => word.test(n.name) && nodeBounds(doc, n.id)).map((n) => n.id);
  return hits.filter((id) => !ancestors(doc, id).some((a) => hits.includes(a)));
}

function findParts(doc: AnimaDocument): Parts {
  const shortest = (ids: string[]) => ids.sort((a, b) => doc.nodes[a]!.name.length - doc.nodes[b]!.name.length)[0];
  return { tail: shortest(outermost(doc, /tail/i)), head: shortest(outermost(doc, /head/i)), legs: outermost(doc, /leg|paw/i) };
}

const named = (doc: AnimaDocument, ids: (string | undefined)[]) => Object.fromEntries(ids.flatMap((id) => (id ? [[id, doc.nodes[id]?.name ?? null]] : [])));

function padded(bs: (Bounds | null)[]): Bounds[] {
  return bs.flatMap((b) => (b ? [{ x: b.x - REGION_PAD, y: b.y - REGION_PAD, width: b.width + 2 * REGION_PAD, height: b.height + 2 * REGION_PAD }] : []));
}

// The minimum gate: rotate one part's rest pose about its pivot; nothing else may change, in the document or outside the part's region.
function moveOne(doc: AnimaDocument, id: string, path: string) {
  const ed = createEditor(clone(doc));
  ed.execute("node.update", { id, props: { transform: { rotation: doc.nodes[id]!.transform.rotation + MOVE_DEGREES } } });
  const d = diffScenes(doc, ed.doc);
  const region = padded([nodeBounds(doc, id), nodeBounds(ed.doc, id)]);
  const inRegion = (x: number, y: number) => region.some((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);
  const outsidePx = pixelDiff(rasterize(doc), rasterize(ed.doc), DIFF_THRESHOLD, (x, y) => !inRegion(x, y)).differing;
  writeDocument(path, ed.doc);
  const onlyThis = d.nodes.added.length + d.nodes.removed.length === 0 && d.nodes.changed.every((c) => c.id === id) && d.tracks.changed.length === 0;
  return { part: doc.nodes[id]!.name, id, onlyThisNodeChanged: onlyThis, outsideRegionPx: outsidePx, reopenedEqual: isDeepStrictEqual(readDocument(path), ed.doc), doc: ed.doc };
}

const summary = (d: SceneDiff) => ({
  nodesAdded: d.nodes.added.map((n) => n.name),
  nodesRemoved: d.nodes.removed.map((n) => n.name),
  nodesChanged: d.nodes.changed.map((n) => `${n.name}: ${n.props.join(", ")}`),
  animations: d.animations,
  tracks: d.tracks,
});

function tailCycle(doc: AnimaDocument, tail: string | undefined) {
  if (!tail) return undefined;
  const scope = new Set(expandScope(doc, [tail]));
  const anim = doc.animations.find((a) => a.id === doc.activeAnimation);
  return anim?.tracks
    .filter((t) => scope.has(t.nodeId) && t.prop === "transform.rotation")
    .map((t) => {
      const back = t.keys.findIndex((k, i) => i > 0 && isDeepStrictEqual(k.value, t.keys[0]!.value));
      return { node: doc.nodes[t.nodeId]!.name, keys: t.keys.length, periodS: back > 0 ? +(t.keys[back]!.time - t.keys[0]!.time).toFixed(3) : null };
    });
}

// Revising one motion may touch only tracks of the tail subtree.
function onlyTailTracks(d: SceneDiff, doc: AnimaDocument, tail: string | undefined): boolean {
  const scope = new Set(tail ? expandScope(doc, [tail]) : []);
  const touched = [...d.tracks.added, ...d.tracks.changed, ...d.tracks.removed].map((k) => k.split(":")[1]!);
  return d.nodes.added.length + d.nodes.removed.length + d.nodes.changed.length === 0 && d.animations.added.length + d.animations.removed.length === 0 && touched.every((id) => scope.has(id));
}

function undoRedo(ed: Editor, snapshots: AnimaDocument[]) {
  const steps = snapshots.length - 1;
  const undo = Array.from({ length: steps }, (_, i) => ed.undo() && isDeepStrictEqual(ed.doc, snapshots[steps - 1 - i]));
  const redo = Array.from({ length: steps }, (_, i) => ed.redo() && isDeepStrictEqual(ed.doc, snapshots[i + 1]));
  return { steps, undoExact: undo.every(Boolean), redoExact: redo.every(Boolean) };
}

async function exportCheck(doc: AnimaDocument, file: (n: string) => string) {
  const anim = doc.animations.find((a) => a.id === doc.activeAnimation);
  const time = anim ? +(anim.duration / 2).toFixed(3) : 0;
  for (const ext of ["png", "svg"]) execFileSync("node", [CLI, "export", file("final.anima"), file(`mid.${ext}`), "--time", String(time)], { encoding: "utf8" });
  execFileSync(PYTHON, ["-I", join(HERE, "tools.py"), "render", file("mid.svg"), file("mid-svg.png"), String(doc.width), String(doc.height), doc.background]);
  writeFileSync(file("mid-editor.png"), rasterize(doc, time).png());
  const [editor, png, svg] = await Promise.all(["mid-editor.png", "mid.png", "mid-svg.png"].map((n) => loadImage(file(n))));
  const px = [editor!, png!, svg!].map((img) => pixels(img, doc.width, doc.height));
  writeFileSync(file("export-compare.png"), compareSheet([[`editor t=${time}`, editor!], ["CLI PNG", png!], ["CLI SVG (resvg)", svg!]], doc.width, doc.height));
  return { time, editorVsPng: diff(px[0]!, px[1]!), editorVsSvg: diff(px[0]!, px[2]!) };
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const client = new OllamaClient(args.ollama);
  const start = readDocument(args.doc);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = resolve(args.out ?? join(HERE, "out", `accept-${args.model.replace(/[^\w.-]+/g, "-")}-${stamp}`));
  mkdirSync(out, { recursive: true });
  const file = (name: string) => join(out, name);
  const parts = findParts(start);
  const partIds = [parts.tail, parts.head, ...parts.legs];
  const metrics: Record<string, unknown> = {
    doc: args.doc,
    model: args.model,
    commit: gitCommit(),
    startedAt: new Date().toISOString(),
    ollama: { version: await client.version(), digest: await modelDigest(client, args.model) },
    parts: named(start, partIds),
    hierarchy: tree(start),
  };
  const save = () => writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

  const moved = [parts.tail, parts.head, parts.legs[0]].flatMap((id) => (id ? [moveOne(start, id, file(`moved-${id}.anima`))] : []));
  metrics.moveOne = moved.map(({ doc: _, ...m }) => m);
  const panels = await Promise.all([["start", start] as const, ...moved.map((m) => [`${m.part} +${MOVE_DEGREES}°`, m.doc] as const)].map(async ([t, d]) => [t, await loadImage(rasterize(d).png())] as [string, Awaited<ReturnType<typeof loadImage>>]));
  writeFileSync(file("moves.png"), compareSheet(panels, start.width, start.height));
  save();

  const ed = createEditor(clone(start));
  const system = systemPrompt(ed);
  writeFileSync(file("system-prompt.txt"), system);
  const cfg: SessionConfig = {
    model: args.model,
    think: args.think,
    attempts: args.attempts,
    checks: true,
    options: { temperature: args.temperature, seed: args.seed, num_ctx: args["num-ctx"], num_predict: args["num-predict"] },
    previewPng: previewBase64,
  };
  metrics.settings = { ...cfg.options, think: cfg.think, attempts: cfg.attempts, checks: cfg.checks, vision: true };
  const snapshots = [clone(ed.doc)];
  const steps: Record<string, unknown>[] = [];
  metrics.steps = steps;
  for (const step of MOTION) {
    process.stderr.write(`${step.id}: ${step.prompt}\n`);
    const before = clone(ed.doc);
    let outcome: StepOutcome;
    try {
      outcome = await runStep(client, ed, cfg, system, step.prompt);
    } catch (err) {
      if (err instanceof StepError) writeFileSync(file(`${step.id}-trace.json`), `${JSON.stringify(err.outcome, null, 2)}\n`);
      throw err;
    }
    writeFileSync(file(`${step.id}-trace.json`), `${JSON.stringify(outcome, null, 2)}\n`);
    const ok = outcome.applied !== undefined;
    const d = diffScenes(before, ed.doc);
    if (ok) snapshots.push(clone(ed.doc));
    writeDocument(file(`${step.id}.anima`), ed.doc);
    if (ed.doc.animations.length) writeFileSync(file(`${step.id}-sheet.png`), await renderContactSheet(ed.doc, { frames: SHEET_FRAMES, mode: "even", cell: 400 }));
    steps.push({
      id: step.id,
      prompt: step.prompt,
      ok,
      latencyMs: outcome.attempts.reduce((s, a) => s + a.latencyMs, 0),
      attempts: outcome.attempts.map(attemptSummary),
      checkWarnings: outcome.checkWarnings?.map((c) => `${c.check} ${c.name}`),
      diff: summary(d),
      existingIdsKept: Object.keys(before.nodes).every((id) => id in ed.doc.nodes),
      partsKept: isDeepStrictEqual(named(ed.doc, partIds), metrics.parts),
      tailCycle: tailCycle(ed.doc, parts.tail),
      ...(step.id === "slower" ? { onlyTailTracksChanged: ok && onlyTailTracks(d, before, parts.tail) } : {}),
    });
    save();
  }

  metrics.history = undoRedo(ed, snapshots);
  writeDocument(file("final.anima"), ed.doc);
  const back = readDocument(file("final.anima"));
  const duration = ed.doc.animations.find((a) => a.id === ed.doc.activeAnimation)?.duration ?? 0;
  const times = Array.from({ length: 5 }, (_, i) => (duration * i) / 4);
  metrics.reopen = { equalDocument: isDeepStrictEqual(back, ed.doc), equalRenders: times.every((t) => pixelDiff(rasterize(ed.doc, t), rasterize(back, t), 0).differing === 0) };
  metrics.export = await exportCheck(ed.doc, file);
  metrics.finalHierarchy = tree(ed.doc);
  metrics.finishedAt = new Date().toISOString();
  save();
  const brief = steps.map((s) => `${s.id}:${s.ok ? "ok" : "failed"}/${(s.attempts as unknown[]).length}`).join(" ");
  process.stdout.write(`${JSON.stringify({ out, steps: brief, history: metrics.history, reopen: metrics.reopen, export: metrics.export, moveOne: metrics.moveOne })}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`accept: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
