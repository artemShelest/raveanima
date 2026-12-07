import { evaluateFrame } from "./animation.js";
import { parseColor } from "./color.js";
import { cameraGroup } from "./doc.js";
import { apply, nodeContours, trimContours, worldMatrix, type Cubic } from "./geometry.js";
import { drawnNodes, hasInside, isKnockoutShape, paintColors, paintShows } from "./paint-roles.js";
import type { AnimaDocument, AnimaNode, Contour } from "./types.js";

// Selection rule and its limits: docs/INK_STYLE_EXPERIMENTS.md#occlusion.
const CLIP_SAMPLES = 25;
const CURVE_SAMPLES = 16;
// World units between the points tested along a far outline: finer than any stroke that could show between them.
const STEP = 1;
const LIVE_PAINT = /^(fill|stroke|trim|opacity|visible)/;

type Pt = { x: number; y: number };
type Leaf = Exclude<AnimaNode, { type: "group" }>;
interface Region {
  edges: [Pt, Pt][];
  evenodd: boolean;
  box: { x0: number; y0: number; x1: number; y1: number };
}
interface Drawn {
  leaf: Leaf;
  order: number;
  opacity: number;
}

const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

function flatten(frame: AnimaDocument, id: string, runs: Cubic[][]): Pt[][] {
  const m = worldMatrix(frame, id);
  return runs.map((run) =>
    run.flatMap((q, i) =>
      Array.from({ length: CURVE_SAMPLES + 1 }, (_, k) => k / CURVE_SAMPLES)
        .slice(i ? 1 : 0)
        .map((t) => apply(m, cubicAt(q.x0, q.c1x, q.c2x, q.x1, t), cubicAt(q.y0, q.c1y, q.c2y, q.y1, t))),
    ),
  );
}

const fullRuns = (contours: Contour[]) => trimContours(contours, 0, 1, 0);

// Canvas fills every contour of a filled shape, closing open ones.
function region(frame: AnimaDocument, n: Leaf): Region {
  const polys = flatten(frame, n.id, fullRuns(nodeContours(n)));
  const edges = polys.flatMap((poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as [Pt, Pt]));
  const pts = polys.flat();
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const box = pts.length ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } : { x0: 0, y0: 0, x1: -1, y1: -1 };
  return { edges, evenodd: n.type === "path" && n.fillRule === "evenodd", box };
}

function contains(r: Region, p: Pt): boolean {
  if (p.x < r.box.x0 || p.x > r.box.x1 || p.y < r.box.y0 || p.y > r.box.y1) return false;
  let winding = 0;
  for (const [a, b] of r.edges) {
    if (a.y <= p.y !== b.y <= p.y) {
      const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (x > p.x) winding += b.y > a.y ? 1 : -1;
    }
  }
  return r.evenodd ? winding % 2 !== 0 : winding !== 0;
}

function distance(r: Region, p: Pt): number {
  let best = Infinity;
  for (const [a, b] of r.edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

function halfStroke(frame: AnimaDocument, n: Leaf): number {
  if (!n.stroke || n.stroke.width <= 0 || !paintShows(n.stroke.paint)) return 0;
  const m = worldMatrix(frame, n.id);
  return (n.stroke.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

function outline(frame: AnimaDocument, n: Leaf): Pt[] {
  const trim = "trimStart" in n ? [n.trimStart, n.trimEnd, n.trimOffset ?? 0] : [0, 1, 0];
  return flatten(frame, n.id, trimContours(nodeContours(n), trim[0]!, trim[1]!, trim[2]!)).flatMap((poly) =>
    poly.flatMap((a, i) => {
      const b = poly[i + 1];
      if (!b) return [a];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP));
      return Array.from({ length: steps }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps }));
    }),
  );
}

const opaque = (n: Leaf) => paintShows(n.fill) && paintColors(n.fill).every((c) => parseColor(c).a >= 1);
const isPaper = (n: Leaf, paper: string) => n.fill.type === "solid" && n.fill.color.toLowerCase() === paper.toLowerCase();

// The group a shape is in, with its nested groups; a shape at the top level or directly in the camera group is
// an object alone.
function sameObject(doc: AnimaDocument, near: string, far: string): boolean {
  const group = doc.nodes[near]?.parent ?? null;
  if (group === null || group === cameraGroup(doc)?.id) return false;
  for (let p = doc.nodes[far]?.parent ?? null; p !== null; p = doc.nodes[p]?.parent ?? null) if (p === group) return true;
  return false;
}

function clipRegions(frame: AnimaDocument, id: string): Region[] {
  const out: Region[] = [];
  for (let p = frame.nodes[id]?.parent ?? null; p; p = frame.nodes[p]?.parent ?? null) {
    const g = frame.nodes[p];
    if (g?.type !== "group" || !g.clip || g.children.length < 2) continue;
    const mask = frame.nodes[g.children[0]!];
    if (mask && mask.type !== "group") out.push(region(frame, mask));
  }
  return out;
}

function eligible(doc: AnimaDocument, n: AnimaNode): n is Leaf {
  if (!isKnockoutShape(n) || paintShows(n.fill)) return false;
  if ("trimStart" in n && (n.trimStart > 0 || n.trimEnd < 1)) return false;
  return !doc.animations.some((a) => a.tracks.some((t) => t.nodeId === n.id && LIVE_PAINT.test(t.prop)));
}

function sampleTimes(doc: AnimaDocument): number[] {
  const duration = doc.animations.find((a) => a.id === doc.activeAnimation)?.duration ?? 0;
  return duration > 0 ? Array.from({ length: CLIP_SAMPLES }, (_, i) => (duration * i) / (CLIP_SAMPLES - 1)) : [0];
}

function hits(doc: AnimaDocument, frame: AnimaDocument, candidates: ReadonlySet<string>, paper: string): { other: Set<string>; own: Set<string> } {
  const other = new Set<string>();
  const own = new Set<string>();
  const drawn: Drawn[] = drawnNodes(frame).flatMap(({ node, opacity }, order) => (node.type === "group" ? [] : [{ leaf: node, order, opacity }]));
  const regions = new Map<string, Region>();
  const regionOf = (n: Leaf) => regions.get(n.id) ?? regions.set(n.id, region(frame, n)).get(n.id)!;
  const clips = new Map<string, Region[]>();
  const clipped = (id: string, p: Pt) => (clips.get(id) ?? clips.set(id, clipRegions(frame, id)).get(id)!).every((r) => contains(r, p));
  const outlines = new Map<string, Pt[]>();
  const outlineOf = (n: Leaf) => outlines.get(n.id) ?? outlines.set(n.id, outline(frame, n)).get(n.id)!;
  for (const near of drawn) {
    if (!candidates.has(near.leaf.id) || near.opacity < 1) continue;
    const inside = regionOf(near.leaf);
    const nearHalf = halfStroke(frame, near.leaf);
    for (const far of drawn) {
      if (far.order >= near.order) break;
      const mine = sameObject(doc, near.leaf.id, far.leaf.id);
      if (mine ? own.has(near.leaf.id) : other.has(near.leaf.id)) continue;
      const margin = nearHalf + halfStroke(frame, far.leaf);
      // A paper fill between them is a knockout too; ignoring it keeps the selection the same before and after.
      const covers = drawn.filter((c) => c.order > far.order && c.order < near.order && c.opacity >= 1 && opaque(c.leaf) && hasInside(c.leaf) && !isPaper(c.leaf, paper));
      const shows = outlineOf(far.leaf).some(
        (p) =>
          contains(inside, p) &&
          distance(inside, p) > margin &&
          clipped(far.leaf.id, p) &&
          clipped(near.leaf.id, p) &&
          !covers.some((c) => contains(regionOf(c.leaf), p) && clipped(c.leaf.id, p)),
      );
      if (shows) (mine ? own : other).add(near.leaf.id);
    }
  }
  return { other, own };
}

/**
 * Closed, unfilled, ink-stroked shapes that another object's earlier-painted line shows through at some sample of
 * the active clip, while no earlier line of their own object does. `ids` limits the candidates (groups expand to
 * their descendants).
 */
export function knockoutCandidates(doc: AnimaDocument, ids?: string[]): string[] {
  const pool = new Set<string>();
  const add = (id: string) => {
    const n = doc.nodes[id];
    if (!n) throw new Error(`style.knockout: no node ${id}`);
    if (n.type === "group") n.children.forEach(add);
    else if (eligible(doc, n)) pool.add(id);
  };
  (ids ?? doc.root).forEach(add);
  if (!pool.size) return [];
  const paper = doc.background;
  const other = new Set<string>();
  const own = new Set<string>();
  for (const t of sampleTimes(doc)) {
    const found = hits(doc, evaluateFrame(doc, t), pool, paper);
    found.other.forEach((id) => other.add(id));
    found.own.forEach((id) => own.add(id));
  }
  return [...pool].filter((id) => other.has(id) && !own.has(id));
}
