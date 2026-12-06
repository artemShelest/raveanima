import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { apply, drawnNodes, evaluateFrame, nodeContours, paintShows, trimContours, worldMatrix, type AnimaDocument, type Bounds } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";
import { canDraw, shownBox, subtree, type Leaf } from "./leaves.js";

// Usage: npx tsx experiments/ink-style/composition.ts <out dir>. Judges each initial document, camera applied.
// A far leaf "crosses" a near leaf when the far leaf's outline (its trimmed contours, each cubic sampled at
// SAMPLES points in artboard coords) enters the near leaf's shown box by the leaf rule of leaves.ts. Boxes, not
// shapes: a line through a wheel box's corner counts though it misses the wheel.
const SAMPLES = 16;

type Pt = { x: number; y: number };
interface Drawn {
  leaf: Leaf;
  order: number;
}

const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

function polylines(frame: AnimaDocument, n: Leaf): Pt[][] {
  const m = worldMatrix(frame, n.id);
  const runs = n.type === "path" || n.type === "rect" || n.type === "ellipse" || n.type === "polygon" || n.type === "star" ? trimContours(nodeContours(n), n.trimStart, n.trimEnd, n.trimOffset ?? 0) : [];
  return runs.map((run) =>
    run.flatMap((q, i) =>
      Array.from({ length: SAMPLES + 1 }, (_, k) => k / SAMPLES)
        .slice(i ? 1 : 0)
        .map((t) => apply(m, cubicAt(q.x0, q.c1x, q.c2x, q.x1, t), cubicAt(q.y0, q.c1y, q.c2y, q.y1, t))),
    ),
  );
}

// Liang-Barsky: does the segment a-b meet the box?
function segmentHits(a: Pt, b: Pt, box: Bounds): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.width - a.x], [-dy, a.y - box.y], [dy, box.y + box.height - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

const crosses = (lines: Pt[][], box: Bounds) => lines.some((l) => l.some((p, i) => (i ? segmentHits(l[i - 1]!, p, box) : l.length === 1 && segmentHits(p, p, box))));

function leaves(frame: AnimaDocument, ids: ReadonlySet<string>): Drawn[] {
  return drawnNodes(frame).flatMap(({ node }, order) => (ids.has(node.id) && node.type !== "group" && canDraw(frame, node) ? [{ leaf: node, order }] : []));
}

const named = (doc: AnimaDocument, re: RegExp) => {
  const ids = new Set<string>();
  for (const n of Object.values(doc.nodes)) if (re.test(n.name)) subtree(doc, n.id).forEach((id) => ids.add(id));
  return ids;
};

/** Pairs (far leaf, near leaf) where the far outline enters the near leaf's box; who paints later is on top. */
function pairs(frame: AnimaDocument, far: Drawn[], near: Drawn[]) {
  return near.flatMap((n) => {
    const box = shownBox(frame, n.leaf);
    if (!box) return [];
    return far.filter((f) => f.leaf.id !== n.leaf.id && crosses(polylines(frame, f.leaf), box)).map((f) => ({ far: f, near: n }));
  });
}

// Over the clip, at WALK_SAMPLES even times: the walker crosses the tree mid-shot, not at t = 0.
const WALK_SAMPLES = 25;

function overlap(doc: AnimaDocument, back: RegExp, front: ReadonlySet<string>, labels: [string, string]): string {
  const duration = doc.animations.find((a) => a.id === doc.activeAnimation)?.duration ?? 0;
  const times = duration > 0 ? Array.from({ length: WALK_SAMPLES }, (_, i) => (duration * i) / (WALK_SAMPLES - 1)) : [0];
  const found = times.map((t) => {
    const frame = evaluateFrame(doc, t);
    return pairs(frame, leaves(frame, named(frame, back)), leaves(frame, front));
  });
  if (!named(doc, back).size) return `no ${labels[0]}`;
  if (!front.size) return `no ${labels[1]}`;
  const hits = found.filter((f) => f.length);
  if (!hits.length) return `apart at ${times.length}/${times.length}`;
  const all = hits.flat();
  const frontOnTop = all.filter((p) => p.near.order > p.far.order).length;
  const on = frontOnTop === all.length ? `${labels[1]} on top` : frontOnTop === 0 ? `${labels[0]} on top` : "mixed";
  return `overlap at ${hits.length}/${times.length}, ${on}`;
}

const filled = (n: Leaf) => n.type !== "text" && n.type !== "image" && n.type !== "path" ? paintShows(n.fill) : n.type === "path" && (n.closed || n.subpaths.some((s) => s.closed)) && paintShows(n.fill);

function hiddenLines(frame: AnimaDocument, bike: ReadonlySet<string>): string {
  const buildings = named(frame, /building/i);
  if (!bike.size) return "no subject";
  if (!buildings.size) return "no building";
  const found = pairs(frame, leaves(frame, buildings), leaves(frame, bike)).filter((p) => p.near.order > p.far.order);
  const open = new Set(found.filter((p) => !filled(p.near.leaf)).map((p) => p.near.leaf.id));
  const covered = new Set(found.filter((p) => filled(p.near.leaf)).map((p) => p.near.leaf.id));
  return `${open.size} unfilled, ${covered.size} filled`;
}

const out = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
for (const name of readdirSync(out).sort()) {
  const dir = join(out, name);
  if (!existsSync(join(dir, "case.json")) || !existsSync(join(dir, "initial.anima"))) continue;
  const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as { subject: string; selected?: { id: string } };
  const doc = readDocument(join(dir, "initial.anima"));
  const subject = c.selected ? subtree(doc, c.selected.id) : new Set<string>();
  if (c.subject === "walker") rows.push(`| ${name} | ${overlap(doc, /branch/i, subject, ["branch", "person"])} | ${overlap(doc, /tree/i, subject, ["tree", "person"])} |`);
  else if (c.subject === "street") rows.push(`| ${name} | ${hiddenLines(evaluateFrame(doc, 0), subject)} | |`);
}
const head = ["| case | walker: branch vs person over the clip; street: bicycle leaves at t = 0 painted over a building line that enters their box | walker: tree (with its branch) vs person |", "|---|---|---|"];
process.stdout.write([...head, ...rows].join("\n") + "\n");
