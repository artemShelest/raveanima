import { cameraGroup } from "./doc.js";
import { apply, IDENTITY, invert, localMatrix, multiply, nodeContours, splitCubic, type Mat } from "./geometry.js";
import { docStyle } from "./style.js";
import type { AnimaDocument, AnimaNode, Contour, PathPoint, ShapeNode } from "./types.js";

/** Drawing units between the displacement field's random values. */
const BOIL_WAVE = 48;
/** Longest drawn segment (drawing units) before it is split, so the wobble bends it. */
const BOIL_STEP = 12;
const MAX_SPLITS = 64;

const drawings = new WeakMap<AnimaDocument, number>();

/** Tag an evaluated document with the animation-local time of the drawing it shows. */
export function markDrawing(doc: AnimaDocument, held: number): void {
  drawings.set(doc, held);
}

/** The drawing time markDrawing gave `doc`; 0 (the rest pose) when it has none. */
export function drawingTime(doc: AnimaDocument): number {
  return drawings.get(doc) ?? 0;
}

function mix(h: number, v: number): number {
  h = Math.imul(h ^ (v | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/** -1..1. */
const unit = (h: number) => ((mix(h, 0x27d4eb2f) >>> 0) / 0xffffffff) * 2 - 1;

const smooth = (f: number) => f * f * (3 - 2 * f);

const lin = (m: Mat, x: number, y: number) => ({ x: m[0] * x + m[2] * y, y: m[1] * x + m[3] * y });

function mapContour(c: Contour, m: Mat): Contour {
  return {
    closed: c.closed,
    points: c.points.map((p) => {
      const q = apply(m, p.x, p.y), i = lin(m, p.inX, p.inY), o = lin(m, p.outX, p.outY);
      return { x: q.x, y: q.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y };
    }),
  };
}

/** Every segment split by de Casteljau into pieces at most about BOIL_STEP long; the curve is unchanged. Rewrites the handles of `points`. */
function subdivide({ points: pts, closed }: Contour): PathPoint[] {
  const n = pts.length;
  const out: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    out.push(a);
    if (!closed && i === n - 1) break;
    const b = pts[(i + 1) % n]!;
    const q = { x0: a.x, y0: a.y, c1x: a.x + a.outX, c1y: a.y + a.outY, c2x: b.x + b.inX, c2y: b.y + b.inY, x1: b.x, y1: b.y };
    const poly = Math.hypot(q.c1x - q.x0, q.c1y - q.y0) + Math.hypot(q.c2x - q.c1x, q.c2y - q.c1y) + Math.hypot(q.x1 - q.c2x, q.y1 - q.c2y);
    const k = Math.min(MAX_SPLITS, Math.ceil(poly / BOIL_STEP));
    let prev = a;
    for (let j = 0; j < k && k > 1; j++) {
      const s = splitCubic(q, j / k, (j + 1) / k);
      prev.outX = s.c1x - prev.x;
      prev.outY = s.c1y - prev.y;
      const end = j === k - 1 ? b : { x: s.x1, y: s.y1, inX: 0, inY: 0, outX: 0, outY: 0 };
      end.inX = s.c2x - end.x;
      end.inY = s.c2y - end.y;
      if (end !== b) out.push(end);
      prev = end;
    }
  }
  return out;
}

// A smooth 2D value-noise displacement of the drawing, the same for every node: outlines that touch or coincide
// (abutting fills, a fill and a separate outline node, a mask and what it clips) stay together. Handles are relative,
// so they move with their anchor and every curve point moves by a convex blend of its anchors' offsets, within `amp`.
// A point on or past an artboard border never crosses into it, so full-bleed shapes stay full-bleed.
function wobble(points: PathPoint[], amp: number, key: number, width: number, height: number): PathPoint[] {
  const lattice = (i: number, j: number, axis: number) => unit(mix(mix(mix(key, i), j), axis));
  const noise = (u: number, v: number, axis: number) => {
    const i = Math.floor(u), j = Math.floor(v), f = smooth(u - i), g = smooth(v - j);
    const top = lattice(i, j, axis) * (1 - f) + lattice(i + 1, j, axis) * f;
    const bottom = lattice(i, j + 1, axis) * (1 - f) + lattice(i + 1, j + 1, axis) * f;
    return top * (1 - g) + bottom * g;
  };
  return points.map((p) => {
    const u = p.x / BOIL_WAVE, v = p.y / BOIL_WAVE;
    const dx = noise(u, v, 1), dy = noise(u, v, 2);
    const k = amp / Math.max(1, Math.hypot(dx, dy));
    return { ...p, x: pin(p.x, p.x + dx * k, width), y: pin(p.y, p.y + dy * k, height) };
  });
}

const EDGE = 1e-6;
const pin = (from: number, to: number, size: number) => (from <= EDGE ? Math.min(to, 0) : from >= size - EDGE ? Math.max(to, size) : to);

const shape = (n: AnimaNode): n is ShapeNode => n.type !== "group" && n.type !== "image" && n.type !== "text";

function boilNode(n: ShapeNode, paper: Mat, amp: number, key: number, doc: AnimaDocument): ShapeNode {
  if (Math.abs(paper[0] * paper[3] - paper[1] * paper[2]) < 1e-12) return n;
  const back = invert(paper);
  const [main, ...subpaths] = nodeContours(n).map((c) => mapContour({ closed: c.closed, points: wobble(subdivide(mapContour(c, paper)), amp, key, doc.width, doc.height) }, back));
  if (!main) return n;
  if (n.type === "path") return { ...n, points: main.points, closed: main.closed, subpaths };
  const { id, name, parent, visible, locked, opacity, transform, fill, stroke, blur, shadow, trimStart, trimEnd, trimOffset } = n;
  return { type: "path", id, name, parent, visible, locked, opacity, transform, fill, stroke, blur, shadow, trimStart, trimEnd, trimOffset, points: main.points, closed: main.closed, subpaths, fillRule: "nonzero" };
}

/**
 * The evaluated document with every shape outline displaced by doc.style boil, as path geometry, in drawing units
 * (the space inside the camera group), keyed by the style seed and drawingTime. The input is not modified.
 */
export function boiled(doc: AnimaDocument): AnimaDocument {
  const { boil, seed } = docStyle(doc);
  if (!(boil > 0)) return doc;
  const cam = cameraGroup(doc)?.id;
  const paper = new Map<string, Mat>();
  const matrixOf = (id: string | null): Mat => {
    const node = id === null ? undefined : doc.nodes[id];
    if (!node || id === cam) return IDENTITY;
    let m = paper.get(id!);
    if (!m) paper.set(id!, (m = multiply(matrixOf(node.parent), localMatrix(node.transform))));
    return m;
  };
  const key = mix(seed, Math.round(drawingTime(doc) * 1e4));
  const nodes = { ...doc.nodes };
  for (const n of Object.values(doc.nodes)) if (shape(n)) nodes[n.id] = boilNode(n, matrixOf(n.id), boil, key, doc);
  return { ...doc, nodes };
}
