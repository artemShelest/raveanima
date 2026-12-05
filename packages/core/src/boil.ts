import { cameraGroup } from "./doc.js";
import { apply, IDENTITY, invert, localMatrix, multiply, nodeContours, splitCubic, type Cubic, type Mat } from "./geometry.js";
import { docStyle } from "./style.js";
import type { AnimaDocument, AnimaNode, Contour, PathPoint, ShapeNode } from "./types.js";

/** Drawing units between the displacement field's random values. */
const BOIL_WAVE = 48;
/** About the side (drawing units) of the mesh cells the field is linear on; cells tile the artboard exactly. */
const MESH = 12;
/** Mesh crossings per segment past which it is cut evenly instead, bounding the cost of huge segments. */
const MAX_CUTS = 4096;
/** Mesh cells around the artboard whose vertices are cached in an array rather than a map. */
const MARGIN = 16;

const drawings = new WeakMap<AnimaDocument, number>();

/**
 * Tag an evaluated document with the doc frame of the drawing it shows: the frame `held` falls in (heldTime's
 * quantization), and for a clip end between frames (`held` >= `end`) the next one, so the last pose is its own drawing.
 */
export function markDrawing(doc: AnimaDocument, held: number, end: number): void {
  const f = held * doc.fps;
  drawings.set(doc, !(doc.fps > 0) ? 0 : held >= end ? Math.ceil(f - 1e-6) : Math.floor(f + 1e-6));
}

/** The drawing frame markDrawing gave `doc`; 0 (the rest pose) when it has none. */
export function drawingFrame(doc: AnimaDocument): number {
  return drawings.get(doc) ?? 0;
}

// Math.hypot may differ by an ulp between engines; this stays on correctly rounded + * / sqrt.
const len = (x: number, y: number) => Math.sqrt(x * x + y * y);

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

type Pt = { x: number; y: number };

interface Field {
  /** Mesh coordinates: the mesh lines are where x, y or x - y is whole. */
  cell(x: number, y: number): Pt;
  /** Where the field takes (x, y), by the linear map of the triangle holding `near` (default: the point itself). */
  move(x: number, y: number, near?: Pt): Pt;
}

// Value noise sampled at the vertices of a triangle mesh (cells of about MESH, split by their down-right diagonal) and
// linear inside each triangle. A cubic piece inside one triangle maps exactly to the cubic through its mapped control
// points, so a segment cut at every mesh line it crosses boils to the same curve whatever anchors it is drawn with,
// and outlines that touch or coincide stay together. Each vertex moves by at most `amp`, every point by a convex blend
// of three. Mesh lines run along the artboard borders and a vertex on or past a border never moves into the artboard,
// so no point on or past it does.
function field(amp: number, key: number, width: number, height: number): Field {
  const lattice = (i: number, j: number, axis: number) => unit(mix(mix(mix(key, i), j), axis));
  const noise = (u: number, v: number, axis: number) => {
    const i = Math.floor(u), j = Math.floor(v), f = smooth(u - i), g = smooth(v - j);
    const top = lattice(i, j, axis) * (1 - f) + lattice(i + 1, j, axis) * f;
    const bottom = lattice(i, j + 1, axis) * (1 - f) + lattice(i + 1, j + 1, axis) * f;
    return top * (1 - g) + bottom * g;
  };
  const nx = Math.max(1, Math.round(width / MESH)), ny = Math.max(1, Math.round(height / MESH));
  const keep = (at: number, d: number, size: number) => (at <= 0 ? Math.min(d, -at) : at >= size ? Math.max(d, size - at) : d);
  const at = (i: number, j: number): Pt => {
    const x = i === nx ? width : (i * width) / nx, y = j === ny ? height : (j * height) / ny;
    const dx = noise(x / BOIL_WAVE, y / BOIL_WAVE, 1), dy = noise(x / BOIL_WAVE, y / BOIL_WAVE, 2);
    const k = amp / Math.max(1, len(dx, dy));
    return { x: keep(x, dx * k, width), y: keep(y, dy * k, height) };
  };
  const cols = nx + 1 + 2 * MARGIN, grid: (Pt | undefined)[] = new Array(cols * (ny + 1 + 2 * MARGIN));
  const far = new Map<number, Map<number, Pt>>();
  const vertex = (i: number, j: number) => {
    if (i >= -MARGIN && i <= nx + MARGIN && j >= -MARGIN && j <= ny + MARGIN) return (grid[(j + MARGIN) * cols + i + MARGIN] ??= at(i, j));
    let row = far.get(i);
    if (!row) far.set(i, (row = new Map()));
    let d = row.get(j);
    if (!d) row.set(j, (d = at(i, j)));
    return d;
  };
  const cell = (x: number, y: number) => ({ x: (x * nx) / width, y: (y * ny) / height });
  const blend = (x: number, y: number, a: Pt, b: Pt, z: Pt, s: number, t: number) => ({ x: x + a.x + s * (b.x - a.x) + t * (z.x - b.x), y: y + a.y + s * (b.y - a.y) + t * (z.y - b.y) });
  return {
    cell,
    move(x, y, near) {
      const u = (x * nx) / width, v = (y * ny) / height;
      const cu = near ? (near.x * nx) / width : u, cv = near ? (near.y * ny) / height : v;
      const i = Math.floor(cu), j = Math.floor(cv), f = u - i, g = v - j;
      const a = vertex(i, j), z = vertex(i + 1, j + 1);
      return cu - i >= cv - j ? blend(x, y, a, vertex(i + 1, j), z, f, g) : blend(x, y, a, vertex(i, j + 1), z, g, f);
    },
  };
}

/** Push the t in (0, 1) where the cubic with Bernstein coefficients p0..p3 crosses a whole number. */
function wholeCrossings(out: number[], p0: number, p1: number, p2: number, p3: number): void {
  const h = (t: number) => {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  };
  const d0 = p1 - p0, d1 = p2 - p1, d2 = p3 - p2;
  const qa = d0 - 2 * d1 + d2, qb = 2 * (d1 - d0);
  const slope = (t: number) => 3 * ((qa * t + qb) * t + d0);
  const disc = qb * qb - 4 * qa * d0;
  // q / qa and d0 / q: the textbook form cancels when qa is tiny (a quadratic raised to a cubic, far from the origin).
  const q = -(qb + (qb < 0 ? -1 : 1) * Math.sqrt(Math.max(0, disc))) / 2;
  const turns = Math.abs(qa) > 1e-12 ? (disc > 0 ? [q / qa, d0 / q] : []) : Math.abs(qb) > 1e-12 ? [-d0 / qb] : [];
  const stops = [0, ...turns.filter((t) => t > 0 && t < 1).sort((a, b) => a - b), 1];
  for (let k = 1; k < stops.length; k++) {
    const t0 = stops[k - 1]!, t1 = stops[k]!, h0 = h(t0), h1 = h(t1), up = h1 > h0;
    const first = up ? Math.floor(h0) + 1 : Math.ceil(h0) - 1;
    for (let level = first; up ? level < h1 : level > h1; level += up ? 1 : -1) {
      let lo = t0, hi = t1, t = t0 + ((t1 - t0) * (level - h0)) / (h1 - h0);
      for (let n = 0; n < 60; n++) {
        const e = h(t) - level;
        if (Math.abs(e) <= 1e-12) break;
        if (e < 0 === up) lo = t;
        else hi = t;
        const next = t - e / slope(t);
        t = next > lo && next < hi ? next : (lo + hi) / 2;
      }
      out.push(t);
    }
  }
}

/** The t `q` is cut at, ascending: every mesh line it crosses, or null past MAX_CUTS. */
function meshCuts(q: Cubic, cell: Field["cell"]): number[] | null {
  const a = cell(q.x0, q.y0), b = cell(q.c1x, q.c1y), c = cell(q.c2x, q.c2y), d = cell(q.x1, q.y1);
  const sweep = (p0: number, p1: number, p2: number, p3: number) => Math.abs(p1 - p0) + Math.abs(p2 - p1) + Math.abs(p3 - p2);
  if (sweep(a.x, b.x, c.x, d.x) + sweep(a.y, b.y, c.y, d.y) + sweep(a.x - a.y, b.x - b.y, c.x - c.y, d.x - d.y) > MAX_CUTS) return null;
  const ts: number[] = [];
  wholeCrossings(ts, a.x, b.x, c.x, d.x);
  wholeCrossings(ts, a.y, b.y, c.y, d.y);
  wholeCrossings(ts, a.x - a.y, b.x - b.y, c.x - c.y, d.x - d.y);
  const sorted = Float64Array.from(ts).sort();
  const out: number[] = [];
  for (const t of sorted) if (t - (out.at(-1) ?? 0) > 1e-9 && 1 - t > 1e-9) out.push(t);
  return out;
}

/** Is the cubic the segment between its ends: both handles on it, within 1e-6 drawing units? */
function straight(q: Cubic): boolean {
  const dx = q.x1 - q.x0, dy = q.y1 - q.y0, l = dx * dx + dy * dy;
  const on = (x: number, y: number) => {
    const px = x - q.x0, py = y - q.y0;
    if (!l) return px * px + py * py < 1e-12;
    const along = (px * dx + py * dy) / l, across = (px * dy - py * dx) / Math.sqrt(l);
    return along >= -1e-9 && along <= 1 + 1e-9 && Math.abs(across) < 1e-6;
  };
  return on(q.c1x, q.c1y) && on(q.c2x, q.c2y);
}

const anchor = ({ x, y }: Pt): PathPoint => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 });

/** The contour through the field, every segment cut at the mesh lines it crosses; a straight one stays straight. */
function boilContour({ points: pts, closed }: Contour, { cell, move }: Field): Contour {
  const n = pts.length;
  if (!n) return { points: [], closed };
  const out = [anchor(move(pts[0]!.x, pts[0]!.y))];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i]!, b = pts[(i + 1) % n]!;
    const line = straight({ x0: a.x, y0: a.y, c1x: a.x + a.outX, c1y: a.y + a.outY, c2x: b.x + b.inX, c2y: b.y + b.inY, x1: b.x, y1: b.y });
    const q = line
      ? { x0: a.x, y0: a.y, c1x: (2 * a.x + b.x) / 3, c1y: (2 * a.y + b.y) / 3, c2x: (a.x + 2 * b.x) / 3, c2y: (a.y + 2 * b.y) / 3, x1: b.x, y1: b.y }
      : { x0: a.x, y0: a.y, c1x: a.x + a.outX, c1y: a.y + a.outY, c2x: b.x + b.inX, c2y: b.y + b.inY, x1: b.x, y1: b.y };
    const cuts = meshCuts(q, cell);
    const ts = [0, ...(cuts ?? Array.from({ length: MAX_CUTS - 1 }, (_, j) => (j + 1) / MAX_CUTS)), 1];
    if (line) {
      for (const t of ts.slice(1, -1)) out.push(anchor(move(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y))));
      if (i < n - 1) out.push(anchor(move(b.x, b.y)));
      continue;
    }
    for (let j = 1; j < ts.length; j++) {
      const s = splitCubic(q, ts[j - 1]!, ts[j]!);
      const from = out.at(-1)!;
      const to = j < ts.length - 1 ? anchor(move(s.x1, s.y1)) : i === n - 1 ? out[0]! : anchor(move(b.x, b.y));
      if (to !== out[0]) out.push(to);
      // Past MAX_CUTS a piece spans several triangles: each control point takes the field where it lies, within amp.
      const near = cuts ? { x: (s.x0 + 3 * s.c1x + 3 * s.c2x + s.x1) / 8, y: (s.y0 + 3 * s.c1y + 3 * s.c2y + s.y1) / 8 } : undefined;
      const c1 = move(s.c1x, s.c1y, near), c2 = move(s.c2x, s.c2y, near);
      from.outX = c1.x - from.x;
      from.outY = c1.y - from.y;
      to.inX = c2.x - to.x;
      to.inY = c2.y - to.y;
    }
  }
  return { points: out, closed };
}

const shape = (n: AnimaNode): n is ShapeNode => n.type !== "group" && n.type !== "image" && n.type !== "text";

function boilNode(n: ShapeNode, paper: Mat, f: Field): ShapeNode {
  if (Math.abs(paper[0] * paper[3] - paper[1] * paper[2]) < 1e-12) return n;
  const back = invert(paper);
  const [main, ...subpaths] = nodeContours(n).map((c) => mapContour(boilContour(mapContour(c, paper), f), back));
  if (!main) return n;
  if (n.type === "path") return { ...n, points: main.points, closed: main.closed, subpaths };
  const { id, name, parent, visible, locked, opacity, transform, fill, stroke, blur, shadow, trimStart, trimEnd, trimOffset } = n;
  return { type: "path", id, name, parent, visible, locked, opacity, transform, fill, stroke, blur, shadow, trimStart, trimEnd, trimOffset, points: main.points, closed: main.closed, subpaths, fillRule: "nonzero" };
}

/**
 * The evaluated document with every drawn shape outline (and every clip mask) displaced by doc.style boil, as path
 * geometry, in drawing units (the space inside the camera group), keyed by the style seed and drawingFrame. The input
 * is not modified.
 */
export function boiled(doc: AnimaDocument): AnimaDocument {
  const { boil, seed } = docStyle(doc);
  if (!(boil > 0) || !(doc.width > 0 && doc.height > 0)) return doc;
  const cam = cameraGroup(doc)?.id;
  const paper = new Map<string, Mat>();
  const matrixOf = (id: string | null): Mat => {
    const node = id === null ? undefined : doc.nodes[id];
    if (!node || id === cam) return IDENTITY;
    let m = paper.get(id!);
    if (!m) paper.set(id!, (m = multiply(matrixOf(node.parent), localMatrix(node.transform))));
    return m;
  };
  // A clip mask draws whether or not it is visible; anything under a hidden group does not draw.
  const masks = new Set(Object.values(doc.nodes).flatMap((n) => (n.type === "group" && n.clip && n.children.length > 1 ? [n.children[0]!] : [])));
  const shown = (n: AnimaNode | undefined): boolean => !n || (n.visible && shown(n.parent === null ? undefined : doc.nodes[n.parent]));
  const f = field(boil, mix(mix(seed, 0x9e3779b9), drawingFrame(doc)), doc.width, doc.height);
  const nodes = { ...doc.nodes };
  for (const n of Object.values(doc.nodes))
    if (shape(n) && (n.visible || masks.has(n.id)) && shown(n.parent === null ? undefined : doc.nodes[n.parent])) nodes[n.id] = boilNode(n, matrixOf(n.id), f);
  return { ...doc, nodes };
}
