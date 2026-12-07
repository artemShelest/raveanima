import { evaluateFrame } from "./animation.js";
import { parseColor } from "./color.js";
import { cameraGroup } from "./doc.js";
import { apply, nodeContours, trimContours, worldMatrix, type Cubic } from "./geometry.js";
import { drawnNodes, hasInside, isClosedShape, isKnockoutShape, paintColors, paintShows } from "./paint-roles.js";
import type { AnimaDocument, AnimaNode, Color } from "./types.js";

// Selection rule and its limits: docs/INK_STYLE_EXPERIMENTS.md#occlusion.
const CLIP_SAMPLES = 25;
const CURVE_SAMPLES = 16;
// World units between the points tested along a far outline: finer than any stroke that could show between them.
const STEP = 1;
const MAX_SHAPES = 2000;
const BUDGET_MS = 3000;
const LIVE_PAINT = /^(fill|stroke|trim|opacity|visible)/;
const LIVE_SHOWN = /^(opacity|visible)/;

type Pt = { x: number; y: number };
type Box = { x0: number; y0: number; x1: number; y1: number };
type Leaf = Exclude<AnimaNode, { type: "group" }>;
interface Region {
  edges: [Pt, Pt][];
  evenodd: boolean;
  box: Box;
}
interface Drawn {
  leaf: Leaf;
  order: number;
  opacity: number;
}
interface Objects {
  group: Map<string, string | null>;
  ancestors: Map<string, Set<string>>;
}
interface Painter extends Drawn {
  ancestors: Set<string>;
  polys: Pt[][];
  box: Box;
}
export interface KnockoutResult {
  ids: string[];
  skipped?: string;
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

// Fill and stroke both follow the trimmed runs, as the renderer draws them.
const drawnRuns = (n: Leaf) => ("trimStart" in n ? trimContours(nodeContours(n), n.trimStart, n.trimEnd, n.trimOffset ?? 0) : trimContours(nodeContours(n), 0, 1, 0));

function boxOf(pts: Pt[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of pts) {
    if (p.x < box.x0) box.x0 = p.x;
    if (p.x > box.x1) box.x1 = p.x;
    if (p.y < box.y0) box.y0 = p.y;
    if (p.y > box.y1) box.y1 = p.y;
  }
  return box;
}

const overlaps = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

function region(frame: AnimaDocument, n: Leaf, runs: Cubic[][] = drawnRuns(n)): Region {
  const polys = flatten(frame, n.id, runs);
  const edges = polys.flatMap((poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as [Pt, Pt]));
  return { edges, evenodd: n.type === "path" && n.fillRule === "evenodd", box: boxOf(polys.flat()) };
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

const strokeShows = (n: Leaf) => !!n.stroke && n.stroke.width > 0 && paintShows(n.stroke.paint);

function halfStroke(frame: AnimaDocument, n: Leaf): number {
  if (!strokeShows(n)) return 0;
  const m = worldMatrix(frame, n.id);
  return (n.stroke!.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

const sameColor = (a: Color, b: Color) => {
  const [p, q] = [parseColor(a), parseColor(b)];
  return p.r === q.r && p.g === q.g && p.b === q.b && p.a === q.a;
};
const isPaper = (n: Leaf, paper: Color) => n.fill.type === "solid" && sameColor(n.fill.color, paper);
const opaque = (n: Leaf) => paintShows(n.fill) && paintColors(n.fill).every((c) => parseColor(c).a >= 1);

// A shape's lines are its stroke, or the edge of a fill that shows against the paper.
function paintsLines(n: Leaf, paper: Color): boolean {
  if (n.type === "text" || n.type === "image") return false;
  return strokeShows(n) || (paintShows(n.fill) && isClosedShape(n) && !isPaper(n, paper));
}

// The part of segment a-b inside the box, as a parameter range (Liang-Barsky).
function clipSegment(a: Pt, b: Pt, box: Box): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, a.x - box.x0], [dx, box.x1 - a.x], [-dy, a.y - box.y0], [dy, box.y1 - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

// Points every STEP world units along the outline, only where it crosses the box.
function* samples(polys: Pt[][], box: Box): Generator<Pt> {
  for (const poly of polys)
    for (let i = 0; i + 1 < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[i + 1]!;
      const span = clipSegment(a, b, box);
      if (!span) continue;
      const steps = Math.max(1, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) * (span[1] - span[0])) / STEP));
      for (let k = 0; k <= steps; k++) {
        const t = span[0] + ((span[1] - span[0]) * k) / steps;
        yield { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
}

function objects(doc: AnimaDocument): Objects {
  const camera = cameraGroup(doc)?.id;
  const group = new Map<string, string | null>();
  const ancestors = new Map<string, Set<string>>();
  for (const n of Object.values(doc.nodes)) {
    group.set(n.id, n.parent !== null && n.parent !== camera ? n.parent : null);
    const up = new Set<string>();
    for (let p = n.parent; p !== null; p = doc.nodes[p]?.parent ?? null) up.add(p);
    ancestors.set(n.id, up);
  }
  return { group, ancestors };
}

function clipRegions(frame: AnimaDocument, id: string): Region[] {
  const out: Region[] = [];
  for (let p = frame.nodes[id]?.parent ?? null; p; p = frame.nodes[p]?.parent ?? null) {
    const g = frame.nodes[p];
    if (g?.type !== "group" || !g.clip || g.children.length < 2) continue;
    const mask = frame.nodes[g.children[0]!];
    // The renderer clips by the mask's whole outline, trim ignored.
    if (mask && mask.type !== "group") out.push(region(frame, mask, trimContours(nodeContours(mask), 0, 1, 0)));
  }
  return out;
}

function eligible(doc: AnimaDocument, n: AnimaNode): n is Leaf {
  if (!isKnockoutShape(n) || paintShows(n.fill)) return false;
  if ("trimStart" in n && (n.trimStart > 0 || n.trimEnd < 1)) return false;
  const tracked = (id: string, prop: RegExp) => doc.animations.some((a) => a.tracks.some((t) => t.nodeId === id && prop.test(t.prop)));
  if (n.locked || tracked(n.id, LIVE_PAINT)) return false;
  for (let p = n.parent; p !== null; p = doc.nodes[p]?.parent ?? null) if (doc.nodes[p]?.locked || tracked(p, LIVE_SHOWN)) return false;
  return true;
}

function sampleTimes(doc: AnimaDocument): number[] {
  const duration = doc.animations.find((a) => a.id === doc.activeAnimation)?.duration ?? 0;
  return duration > 0 ? Array.from({ length: CLIP_SAMPLES }, (_, i) => (duration * i) / (CLIP_SAMPLES - 1)) : [0];
}

function hits(frame: AnimaDocument, candidates: ReadonlySet<string>, objectOf: Objects, paper: Color, found: { other: Set<string>; own: Set<string> }, deadline: number): boolean {
  const drawn: Drawn[] = drawnNodes(frame).flatMap(({ node, opacity }, order) => (node.type === "group" ? [] : [{ leaf: node, order, opacity }]));
  const painters: Painter[] = drawn.flatMap((d) => {
    if (!paintsLines(d.leaf, paper)) return [];
    const polys = flatten(frame, d.leaf.id, drawnRuns(d.leaf));
    return [{ ...d, ancestors: objectOf.ancestors.get(d.leaf.id) ?? new Set(), polys, box: boxOf(polys.flat()) }];
  });
  const memo = <T>(make: (n: Leaf) => T) => {
    const cache = new Map<string, T>();
    return (n: Leaf) => cache.get(n.id) ?? cache.set(n.id, make(n)).get(n.id)!;
  };
  const regionOf = memo((n) => region(frame, n));
  const clipsOf = memo((n) => clipRegions(frame, n.id));
  const clipped = (n: Leaf, p: Pt) => clipsOf(n).every((r) => contains(r, p));
  const covering = memo((n) => opaque(n) && hasInside(n) && !isPaper(n, paper));
  let ticks = 0;
  const late = () => ++ticks % 256 === 0 && Date.now() > deadline;
  for (const near of drawn) {
    const id = near.leaf.id;
    if (!candidates.has(id) || near.opacity < 1 || (found.other.has(id) && found.own.has(id))) continue;
    const inside = regionOf(near.leaf);
    const nearHalf = halfStroke(frame, near.leaf);
    const group = objectOf.group.get(id) ?? null;
    for (const far of painters) {
      if (far.order >= near.order) break;
      if (!overlaps(far.box, inside.box)) continue;
      const set = group !== null && far.ancestors.has(group) ? found.own : found.other;
      if (set.has(id)) continue;
      if (late()) return false;
      const margin = nearHalf + halfStroke(frame, far.leaf);
      let covers: Leaf[] | undefined;
      // A paper fill between them is a knockout too; ignoring it keeps the selection the same before and after.
      const covered = (p: Pt) =>
        (covers ??= drawn.filter((c) => c.order > far.order && c.order < near.order && c.opacity >= 1 && covering(c.leaf)).map((c) => c.leaf)).some(
          (c) => contains(regionOf(c), p) && clipped(c, p),
        );
      for (const p of samples(far.polys, inside.box)) {
        if (late()) return false;
        if (contains(inside, p) && distance(inside, p) > margin && clipped(far.leaf, p) && clipped(near.leaf, p) && !covered(p)) {
          set.add(id);
          break;
        }
      }
    }
  }
  return true;
}

/** `ids` limits the candidates; groups expand to their descendants. */
export function knockoutCandidates(doc: AnimaDocument, ids?: string[]): KnockoutResult {
  const pool = new Set<string>();
  const add = (id: string) => {
    const n = doc.nodes[id];
    if (!n) throw new Error(`style.knockout: no node ${id}`);
    if (n.type === "group") n.children.forEach(add);
    else if (eligible(doc, n)) pool.add(id);
  };
  (ids ?? doc.root).forEach(add);
  if (!pool.size) return { ids: [] };
  const shapes = Object.values(doc.nodes).filter((n) => n.type !== "group").length;
  if (shapes > MAX_SHAPES) return { ids: [], skipped: `the scene has ${shapes} shapes, over the ${MAX_SHAPES} the knockout pass reads` };
  const objectOf = objects(doc);
  const found = { other: new Set<string>(), own: new Set<string>() };
  const deadline = Date.now() + BUDGET_MS;
  for (const t of sampleTimes(doc)) {
    if (!hits(evaluateFrame(doc, t), pool, objectOf, doc.background, found, deadline)) return { ids: [], skipped: `the knockout pass ran past ${BUDGET_MS} ms` };
  }
  return { ids: [...pool].filter((id) => found.other.has(id) && !found.own.has(id)) };
}
