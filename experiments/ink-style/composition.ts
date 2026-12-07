import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { shownBox } from "@raveanima/agent";
import { apply, drawnNodes, evaluateFrame, nodeContours, paintShows, trimContours, worldMatrix, type AnimaDocument, type AnimaNode, type Bounds } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";

// Usage and method: RESULTS.md#composition-ab.
const CURVE_SAMPLES = 16;
const CLIP_SAMPLES = 25;

type Leaf = Exclude<AnimaNode, { type: "group" }>;
type Pt = { x: number; y: number };
interface Drawn {
  leaf: Leaf;
  order: number;
  box: Bounds;
}
interface Crossing {
  far: Drawn;
  near: Drawn;
  covered: boolean;
}

const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

function outline(frame: AnimaDocument, n: Leaf): Pt[][] {
  if (n.type === "text" || n.type === "image") return [];
  const m = worldMatrix(frame, n.id);
  return trimContours(nodeContours(n), n.trimStart, n.trimEnd, n.trimOffset ?? 0).map((run) =>
    run.flatMap((q, i) =>
      Array.from({ length: CURVE_SAMPLES + 1 }, (_, k) => k / CURVE_SAMPLES)
        .slice(i ? 1 : 0)
        .map((t) => apply(m, cubicAt(q.x0, q.c1x, q.c2x, q.x1, t), cubicAt(q.y0, q.c1y, q.c2y, q.y1, t))),
    ),
  );
}

// Liang-Barsky: the midpoint of the part of segment a-b inside the box, or null when it misses.
function clippedMid(a: Pt, b: Pt, box: Bounds): Pt | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.width - a.x], [-dy, a.y - box.y], [dy, box.y + box.height - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  const t = (t0 + t1) / 2;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

const inside = (p: Pt, b: Bounds) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
// A closed two-point path is a line: it has no inside to see through or to fill.
const hasInside = (n: Leaf) =>
  n.type === "path" ? [{ closed: n.closed, points: n.points }, ...n.subpaths].some((c) => c.closed && c.points.length > 2) : n.type !== "text" && n.type !== "image";
const filled = (n: Leaf) => hasInside(n) && n.type !== "text" && n.type !== "image" && paintShows(n.fill);

function drawn(frame: AnimaDocument): Drawn[] {
  return drawnNodes(frame).flatMap(({ node }, order) => {
    if (node.type === "group") return [];
    const box = shownBox(frame, node);
    return box ? [{ leaf: node, order, box }] : [];
  });
}

const named = (doc: AnimaDocument, re: RegExp) => {
  const ids = new Set<string>();
  for (const n of Object.values(doc.nodes)) if (re.test(n.name)) subtree(doc, n.id).forEach((id) => ids.add(id));
  return ids;
};

function subtree(doc: AnimaDocument, id: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: string) => {
    out.add(n);
    const node = doc.nodes[n];
    if (node?.type === "group") node.children.forEach(visit);
  };
  visit(id);
  return out;
}

// A crossing is covered when every piece of the far outline inside the near box lies in the box of a filled leaf
// painted between the two.
function crossings(frame: AnimaDocument, far: ReadonlySet<string>, near: ReadonlySet<string>): Crossing[] {
  const all = drawn(frame);
  return all
    .filter((n) => near.has(n.leaf.id))
    .flatMap((n) =>
      all
        .filter((f) => far.has(f.leaf.id) && f.leaf.id !== n.leaf.id)
        .flatMap((f) => {
          const mids = outline(frame, f.leaf).flatMap((l) => l.slice(1).flatMap((p, i) => clippedMid(l[i]!, p, n.box) ?? []));
          if (!mids.length) return [];
          const [lo, hi] = f.order < n.order ? [f.order, n.order] : [n.order, f.order];
          const covers = all.filter((c) => c.order > lo && c.order < hi && filled(c.leaf));
          return [{ far: f, near: n, covered: mids.every((p) => covers.some((c) => inside(p, c.box))) }];
        }),
    );
}

function sampleTimes(doc: AnimaDocument): number[] {
  const duration = doc.animations.find((a) => a.id === doc.activeAnimation)?.duration ?? 0;
  return duration > 0 ? Array.from({ length: CLIP_SAMPLES }, (_, i) => (duration * i) / (CLIP_SAMPLES - 1)) : [0];
}

function overClip(doc: AnimaDocument, far: ReadonlySet<string>, near: ReadonlySet<string>) {
  const times = sampleTimes(doc);
  return { n: times.length, at: times.map((t) => crossings(evaluateFrame(doc, t), far, near)) };
}

function overlap(doc: AnimaDocument, far: ReadonlySet<string>, near: ReadonlySet<string>, labels: [string, string]): string {
  const { n, at } = overClip(doc, far, near);
  const hits = at.filter((c) => c.length);
  if (!hits.length) return `apart (${n})`;
  const all = hits.flat();
  const nearOnTop = all.filter((c) => c.near.order > c.far.order).length;
  const on = nearOnTop === all.length ? `${labels[1]} on top` : nearOnTop === 0 ? `${labels[0]} on top` : "mixed";
  return `${hits.length}/${n}, ${on}`;
}

// Lines of anything else that show through an unfilled leaf of the subject with an inside, painted over them.
function seeThrough(doc: AnimaDocument, near: ReadonlySet<string>): string {
  const far = new Set(Object.keys(doc.nodes).filter((id) => !near.has(id)));
  const { n, at } = overClip(doc, far, near);
  const shows = at.map((cs) => cs.filter((c) => c.near.order > c.far.order && hasInside(c.near.leaf) && !filled(c.near.leaf)));
  const open = shows.map((cs) => cs.filter((c) => !c.covered));
  const names = (cs: Crossing[][]) => [...new Set(cs.flat().map((c) => `${c.far.leaf.name} > ${c.near.leaf.name}`))].join("; ");
  const covered = shows.map((cs) => cs.filter((c) => c.covered));
  const hits = open.filter((cs) => cs.length).length;
  return `${hits}/${n}${hits ? `: ${names(open)}` : ""}${covered.some((cs) => cs.length) ? ` (covered by a fill: ${names(covered)})` : ""}`;
}

const out = resolve(process.argv[2] ?? ".");
const file = process.argv[3] ?? "initial.anima";
const rows: string[] = [];
for (const name of readdirSync(out).sort()) {
  const dir = join(out, name);
  if (!existsSync(join(dir, "case.json")) || !existsSync(join(dir, file))) continue;
  const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as { subject: string; selected?: { id: string } };
  const doc = readDocument(join(dir, file));
  const subject = c.selected ? subtree(doc, c.selected.id) : new Set<string>();
  if (c.subject === "walker") rows.push(`| ${name} | ${overlap(doc, named(doc, /branch/i), subject, ["branch", "person"])} | ${seeThrough(doc, subject)} |`);
  else if (c.subject === "street") rows.push(`| ${name} | - | ${seeThrough(doc, subject)} |`);
}
const head = ["| case | walker: branch and person boxes meet (samples), paint order | lines through an unfilled shape of the subject (samples: far > near) |", "|---|---|---|"];
process.stdout.write([...head, ...rows].join("\n") + "\n");
