import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { loadImage } from "@napi-rs/canvas";
import { z } from "zod";
import { diffScenes, expandScope, OllamaClient, runStep, StepError, systemPrompt, type SceneDiff, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import { clone, createEditor, nodeBounds, type AnimaDocument, type Bounds, type Editor, type Keyframe } from "@raveanima/core";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { renderContactSheet } from "../../packages/headless/src/render.js";
import { previewBase64 } from "../stage0/evidence.js";
import { compareSheet, diff, pixels, type Fidelity } from "./fidelity.js";
import { attemptSummary, gitCommit, MODEL_ARGS, MODEL_USAGE, modelDigest, modelOptions, parseCli, tree } from "./harness.js";
import { pixelDiff, rasterize } from "./sheet.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CLI = join(HERE, "../../packages/headless/dist/anima.js");
const PYTHON = join(HERE, ".venv/bin/python");

const MOTION = [
  { id: "tail", prompt: "Animate the cat's tail wagging." },
  { id: "walk", prompt: "Make the cat walk." },
  { id: "slower", prompt: "Make the tail wag slower." },
] as const;

const MOVE_DEGREES = 20;
const DIFF_THRESHOLD = 32;
// Stroke half-width plus antialiasing around a part's geometric bounds, as in smoke.ts.
const REGION_PAD = 6;
const SHEET_FRAMES = 9;
const MIN_SWING_DEGREES = 5;
// resvg and Skia antialias edges differently; the recorded runs stay below 0.03 %.
const SVG_TOLERANCE_PCT = 0.1;
const TAIL = /\btail\b/;
const HEAD = /\bhead\b/;
const LEG = /\b(leg|paw)s?\b/;

const USAGE = `Usage: npx tsx experiments/stage4/accept.ts --doc file.anima [--out dir]\n  ${MODEL_USAGE}`;

const Args = z.object({ doc: z.string({ error: "is required" }).min(1, "is required"), out: z.string().optional(), ...MODEL_ARGS });

interface Parts {
  tails: string[];
  head?: string;
  legs: string[];
}

const ancestors = (doc: AnimaDocument, id: string): string[] => {
  const p = doc.nodes[id]?.parent;
  return p ? [p, ...ancestors(doc, p)] : [];
};

// "BackLegDark", "leg_back_far" and "far-leg-left" all name a leg.
const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").toLowerCase();

// Outermost drawn nodes: a "Head" group, not the "Head Shape" inside it; recognition can leave empty groups.
function outermost(doc: AnimaDocument, word: RegExp): string[] {
  const hits = Object.values(doc.nodes)
    .filter((n) => word.test(words(n.name)) && nodeBounds(doc, n.id))
    .sort((a, b) => a.name.length - b.name.length || a.id.localeCompare(b.id, "en", { numeric: true }))
    .map((n) => n.id);
  return hits.filter((id) => !ancestors(doc, id).some((a) => hits.includes(a)));
}

const findParts = (doc: AnimaDocument): Parts => ({ tails: outermost(doc, TAIL), head: outermost(doc, HEAD)[0], legs: outermost(doc, LEG) });

const named = (doc: AnimaDocument, ids: (string | undefined)[]) => Object.fromEntries(ids.flatMap((id) => (id ? [[id, doc.nodes[id]?.name ?? null]] : [])));

function padded(bs: (Bounds | null)[]): Bounds[] {
  return bs.flatMap((b) => (b ? [{ x: b.x - REGION_PAD, y: b.y - REGION_PAD, width: b.width + 2 * REGION_PAD, height: b.height + 2 * REGION_PAD }] : []));
}

function moveOne(doc: AnimaDocument, id: string, path: string) {
  const ed = createEditor(clone(doc));
  ed.execute("node.update", { id, props: { transform: { rotation: doc.nodes[id]!.transform.rotation + MOVE_DEGREES } } });
  const d = diffScenes(doc, ed.doc);
  const region = padded([nodeBounds(doc, id), nodeBounds(ed.doc, id)]);
  const inRegion = (x: number, y: number) => region.some((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);
  const [a, b] = [rasterize(doc), rasterize(ed.doc)];
  const outsideRegionPx = pixelDiff(a, b, DIFF_THRESHOLD, (x, y) => !inRegion(x, y)).differing;
  const insideRegionPx = pixelDiff(a, b, DIFF_THRESHOLD, inRegion).differing;
  writeDocument(path, ed.doc);
  const onlyThisNodeChanged = d.nodes.added.length + d.nodes.removed.length === 0 && d.nodes.changed.every((c) => c.id === id) && d.tracks.changed.length === 0;
  const reopenedEqual = isDeepStrictEqual(readDocument(path), ed.doc);
  const pass = onlyThisNodeChanged && outsideRegionPx === 0 && insideRegionPx > 0 && reopenedEqual;
  return { part: doc.nodes[id]!.name, id, pass, onlyThisNodeChanged, outsideRegionPx, insideRegionPx, reopenedEqual, doc: ed.doc };
}

const summary = (d: SceneDiff) => ({
  doc: d.doc,
  nodesAdded: d.nodes.added.map((n) => n.name),
  nodesRemoved: d.nodes.removed.map((n) => n.name),
  nodesChanged: d.nodes.changed.map((n) => `${n.name}: ${n.props.join(", ")}`),
  animations: d.animations,
  tracks: d.tracks,
});

const tailScope = (doc: AnimaDocument, parts: Parts) => new Set(expandScope(doc, parts.tails));

const range = (keys: Keyframe[]) => (keys.length ? Math.max(...keys.map((k) => Number(k.value))) - Math.min(...keys.map((k) => Number(k.value))) : 0);

// One full cycle: the next key that repeats key 0's value and heads the same way (0, +a, 0, -a, 0 is one cycle).
function cyclePeriod(keys: Keyframe[]): number | null {
  const slope = (i: number) => Math.sign(Number(keys[i + 1]!.value) - Number(keys[i]!.value));
  for (let k = 1; k < keys.length; k++)
    if (isDeepStrictEqual(keys[k]!.value, keys[0]!.value) && (k === keys.length - 1 || slope(k) === slope(0)) && range(keys.slice(0, k + 1)) >= MIN_SWING_DEGREES)
      return +(keys[k]!.time - keys[0]!.time).toFixed(3);
  return null;
}

function tailCycles(doc: AnimaDocument, parts: Parts) {
  const scope = tailScope(doc, parts);
  const anim = doc.animations.find((a) => a.id === doc.activeAnimation);
  return (anim?.tracks ?? []).filter((t) => scope.has(t.nodeId) && t.prop === "transform.rotation").map((t) => ({ node: doc.nodes[t.nodeId]!.name, keys: t.keys.length, periodS: cyclePeriod(t.keys) }));
}

function onlyTailTracks(d: SceneDiff, before: AnimaDocument, parts: Parts): boolean {
  const scope = tailScope(before, parts);
  const touched = [...d.tracks.added, ...d.tracks.changed, ...d.tracks.removed].map((k) => k.split(":")[1]!);
  const untouched = d.doc.length + d.nodes.added.length + d.nodes.removed.length + d.nodes.changed.length + d.animations.added.length + d.animations.removed.length + d.animations.changed.length === 0;
  return untouched && touched.length > 0 && touched.every((id) => scope.has(id));
}

function undoRedo(ed: Editor, snapshots: AnimaDocument[]) {
  const steps = snapshots.length - 1;
  const undo = Array.from({ length: steps }, (_, i) => ed.undo() && isDeepStrictEqual(ed.doc, snapshots[steps - 1 - i]));
  const redo = Array.from({ length: steps }, (_, i) => ed.redo() && isDeepStrictEqual(ed.doc, snapshots[i + 1]));
  return { steps, undoExact: undo.every(Boolean), redoExact: redo.every(Boolean) };
}

async function exportCheck(doc: AnimaDocument, file: (n: string) => string): Promise<{ time: number; editorVsPng: Fidelity; editorVsSvg: Fidelity }> {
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

async function motionStep(client: OllamaClient, ed: Editor, cfg: SessionConfig, system: string, step: (typeof MOTION)[number], parts: Parts, file: (n: string) => string) {
  process.stderr.write(`${step.id}: ${step.prompt}\n`);
  const before = clone(ed.doc);
  const partIds = [...parts.tails, parts.head, ...parts.legs];
  let outcome: StepOutcome;
  try {
    outcome = await runStep(client, ed, cfg, system, step.prompt);
  } catch (err) {
    if (err instanceof StepError) writeFileSync(file(`${step.id}-trace.json`), `${JSON.stringify(err.outcome, null, 2)}\n`);
    throw err;
  }
  writeFileSync(file(`${step.id}-trace.json`), `${JSON.stringify(outcome, null, 2)}\n`);
  const d = diffScenes(before, ed.doc);
  writeDocument(file(`${step.id}.anima`), ed.doc);
  if (ed.doc.animations.length) writeFileSync(file(`${step.id}-sheet.png`), await renderContactSheet(ed.doc, { frames: SHEET_FRAMES, mode: "even", cell: 400 }));
  return {
    id: step.id,
    prompt: step.prompt,
    applied: outcome.applied !== undefined,
    latencyMs: outcome.attempts.reduce((s, a) => s + a.latencyMs, 0),
    attempts: outcome.attempts.map(attemptSummary),
    checkWarnings: outcome.checkWarnings?.map((c) => `${c.check} ${c.name}`),
    diff: summary(d),
    idsKept: Object.keys(before.nodes).every((id) => id in ed.doc.nodes) && isDeepStrictEqual(named(ed.doc, partIds), named(before, partIds)),
    tailCycles: tailCycles(ed.doc, parts),
    onlyTailTracksChanged: onlyTailTracks(d, before, parts),
  };
}

type StepResult = Awaited<ReturnType<typeof motionStep>>;

interface FinalChecks {
  history: ReturnType<typeof undoRedo>;
  reopen: { equalDocument: boolean; equalRenders: boolean };
  export: Awaited<ReturnType<typeof exportCheck>>;
}

function verdict(parts: Parts, moved: ReturnType<typeof moveOne>[], steps: StepResult[], m: FinalChecks, final: AnimaDocument): Record<string, boolean> {
  const step = (id: string) => steps.find((s) => s.id === id);
  const period = (s?: StepResult) => {
    const ps = (s?.tailCycles ?? []).map((c) => c.periodS);
    return ps.length && ps.every((p) => p !== null) ? Math.max(...(ps as number[])) : null;
  };
  const anim = final.animations.find((a) => a.id === final.activeAnimation);
  const swings = (id: string) => !!anim?.tracks.some((t) => expandScope(final, [id]).includes(t.nodeId) && t.prop === "transform.rotation" && range(t.keys) >= MIN_SWING_DEGREES);
  const [before, after] = [period(step("walk")), period(step("slower"))];
  const items: Record<string, boolean> = { "parts found": parts.tails.length > 0 && !!parts.head && parts.legs.length > 0 };
  for (const [label, id] of [["tail", parts.tails[0]], ["head", parts.head], ["leg", parts.legs[0]]] as const) items[`move one ${label}`] = !!moved.find((x) => x.id === id)?.pass;
  for (const s of MOTION) items[`${s.id} applied, ids kept`] = !!step(s.id)?.applied && !!step(s.id)?.idsKept;
  items["tail wags"] = period(step("tail")) !== null;
  items["walk swings every leg"] = parts.legs.length > 0 && parts.legs.every(swings);
  items["slower: only tail tracks, longer cycle"] = !!step("slower")?.onlyTailTracksChanged && before !== null && after !== null && after > before;
  items["undo/redo exact"] = m.history.undoExact && m.history.redoExact;
  items["save/reopen identical"] = m.reopen.equalDocument && m.reopen.equalRenders;
  items["export matches editor"] = m.export.editorVsPng.pctDiffering === 0 && m.export.editorVsSvg.pctDiffering <= SVG_TOLERANCE_PCT;
  return items;
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2), Args, USAGE);
  const client = new OllamaClient(args.ollama);
  const start = readDocument(args.doc);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = resolve(args.out ?? join(HERE, "out", `accept-${args.model.replace(/[^\w.-]+/g, "-")}-${stamp}`));
  mkdirSync(out, { recursive: true });
  const file = (name: string) => join(out, name);
  const parts = findParts(start);
  const metrics: Record<string, unknown> = {
    doc: args.doc,
    model: args.model,
    git: gitCommit(),
    startedAt: new Date().toISOString(),
    ollama: { version: await client.version(), digest: await modelDigest(client, args.model) },
    parts: { tails: named(start, parts.tails), head: named(start, [parts.head]), legs: named(start, parts.legs) },
    hierarchy: tree(start),
  };
  const save = () => writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

  const moved = [parts.tails[0], parts.head, parts.legs[0]].flatMap((id) => (id ? [moveOne(start, id, file(`moved-${id}.anima`))] : []));
  metrics.moveOne = moved.map(({ doc: _, ...m }) => m);
  const panels = await Promise.all([["start", start] as const, ...moved.map((m) => [`${m.part} +${MOVE_DEGREES}°`, m.doc] as const)].map(async ([t, d]) => [t, await loadImage(rasterize(d).png())] as [string, Awaited<ReturnType<typeof loadImage>>]));
  writeFileSync(file("moves.png"), compareSheet(panels, start.width, start.height));
  save();

  const ed = createEditor(clone(start));
  const system = systemPrompt(ed);
  writeFileSync(file("system-prompt.txt"), system);
  const cfg: SessionConfig = { model: args.model, think: args.think, attempts: args.attempts, checks: true, options: modelOptions(args), previewPng: previewBase64 };
  metrics.settings = { ...cfg.options, think: cfg.think, attempts: cfg.attempts, checks: cfg.checks, vision: true };
  const snapshots = [clone(ed.doc)];
  const steps: StepResult[] = [];
  metrics.steps = steps;
  for (const step of MOTION) {
    const result = await motionStep(client, ed, cfg, system, step, parts, file);
    if (result.applied) snapshots.push(clone(ed.doc));
    steps.push(result);
    save();
  }

  const history = undoRedo(ed, snapshots);
  writeDocument(file("final.anima"), ed.doc);
  const back = readDocument(file("final.anima"));
  const duration = ed.doc.animations.find((a) => a.id === ed.doc.activeAnimation)?.duration ?? 0;
  const times = Array.from({ length: 5 }, (_, i) => (duration * i) / 4);
  const reopen = { equalDocument: isDeepStrictEqual(back, ed.doc), equalRenders: times.every((t) => pixelDiff(rasterize(ed.doc, t), rasterize(back, t), 0).differing === 0) };
  const checks: FinalChecks = { history, reopen, export: await exportCheck(ed.doc, file) };
  Object.assign(metrics, checks, { finalHierarchy: tree(ed.doc) });
  const items = verdict(parts, moved, steps, checks, ed.doc);
  const failed = Object.keys(items).filter((k) => !items[k]);
  metrics.verdict = { items, failed };
  metrics.finishedAt = new Date().toISOString();
  save();
  process.stdout.write(`${JSON.stringify({ out, failed })}\n`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err: unknown) => {
  process.stderr.write(`accept: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
