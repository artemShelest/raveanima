import { isDeepStrictEqual } from "node:util";
import { apply, evaluate, invert, nodeBounds, worldMatrix, type AnimaDocument, type Animation, type Bounds } from "../../packages/core/src/index.js";
import { diffScenes } from "./diff.js";

const PIVOT_PROPS = new Set(["transform.rotation", "transform.scaleX", "transform.scaleY"]);
const PIVOT_MARGIN_RATIO = 0.1;
const PIVOT_MARGIN_MIN = 8;
const TIME_SAMPLES = 4;

interface Point {
  x: number;
  y: number;
}

export interface CheckIssue {
  check: "off-canvas" | "pivot-outside";
  nodeId: string;
  name: string;
  time: number;
  bounds: Bounds;
  pivot: Point;
  localBounds: Bounds;
  margin?: number;
}

export function sceneIssues(before: AnimaDocument, after: AnimaDocument): CheckIssue[] {
  const ids = touchedNodes(before, after);
  const anim = activeAnimation(after);
  const times = sampleTimes(anim);
  const frames = times.map((t) => ({ t, doc: evaluate(after, t) }));
  const pivoting = new Set(anim?.tracks.filter((t) => PIVOT_PROPS.has(t.prop) && varies(t.keys)).map((t) => t.nodeId));
  const offCanvas = ids.flatMap((id) => frames.map(({ t, doc }) => issue("off-canvas", doc, id, t)).find((i) => i && outside(i.bounds, after)) ?? []);
  const offIds = new Set(offCanvas.map((i) => i.nodeId));
  const pivots = ids.filter((id) => pivoting.has(id)).flatMap((id) => pivotIssue(frames[0]!.doc, id) ?? []);
  return [...offCanvas.filter((i) => !ancestors(after, i.nodeId).some((a) => offIds.has(a))), ...pivots];
}

function ancestors(doc: AnimaDocument, id: string): string[] {
  const parent = doc.nodes[id]?.parent;
  return parent ? [parent, ...ancestors(doc, parent)] : [];
}

function touchedNodes(before: AnimaDocument, after: AnimaDocument): string[] {
  const diff = diffScenes(before, after);
  const fromTracks = [...diff.tracks.added, ...diff.tracks.changed].map((key) => key.split(":")[1]!);
  const ids = [...diff.nodes.added.map((n) => n.id), ...diff.nodes.changed.map((n) => n.id), ...fromTracks];
  return [...new Set(ids)].filter((id) => after.nodes[id]);
}

function activeAnimation(doc: AnimaDocument): Animation | undefined {
  return doc.animations.find((a) => a.id === doc.activeAnimation);
}

function sampleTimes(anim: Animation | undefined): number[] {
  if (!anim || anim.duration <= 0) return [0];
  return Array.from({ length: TIME_SAMPLES + 1 }, (_, i) => (anim.duration * i) / TIME_SAMPLES);
}

function varies(keys: { value: unknown }[]): boolean {
  return keys.some((k) => !isDeepStrictEqual(k.value, keys[0]!.value));
}

function issue(check: CheckIssue["check"], doc: AnimaDocument, id: string, time: number): CheckIssue | undefined {
  const bounds = nodeBounds(doc, id);
  if (!bounds) return undefined;
  const node = doc.nodes[id]!;
  const m = worldMatrix(doc, id);
  const pivot = apply(m, node.transform.originX, node.transform.originY);
  return { check, nodeId: id, name: node.name, time, bounds, pivot, localBounds: boundsOf(corners(bounds).map((p) => apply(invert(m), p.x, p.y))) };
}

function pivotIssue(doc: AnimaDocument, id: string): CheckIssue | undefined {
  const i = issue("pivot-outside", doc, id, 0);
  if (!i) return undefined;
  const margin = Math.max(PIVOT_MARGIN_MIN, PIVOT_MARGIN_RATIO * Math.max(i.bounds.width, i.bounds.height));
  return contains(i.bounds, i.pivot, margin) ? undefined : { ...i, margin };
}

function corners(b: Bounds): Point[] {
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.width, y: b.y },
    { x: b.x, y: b.y + b.height },
    { x: b.x + b.width, y: b.y + b.height },
  ];
}

function boundsOf(points: Point[]): Bounds {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

function outside(b: Bounds, doc: AnimaDocument): boolean {
  return b.x + b.width < 0 || b.y + b.height < 0 || b.x > doc.width || b.y > doc.height;
}

function contains(b: Bounds, p: Point, margin: number): boolean {
  return p.x >= b.x - margin && p.x <= b.x + b.width + margin && p.y >= b.y - margin && p.y <= b.y + b.height + margin;
}

const r = (v: number) => Math.round(v);
const span = (b: Bounds) => `x ${r(b.x)}..${r(b.x + b.width)}, y ${r(b.y)}..${r(b.y + b.height)}`;

function describe(i: CheckIssue, doc: AnimaDocument): string {
  const who = `${i.nodeId} "${i.name}"`;
  if (i.check === "off-canvas")
    return (
      `${who} is off-canvas: at t=${+i.time.toFixed(2)} s its world bounds (${span(i.bounds)}) lie entirely outside the ${doc.width}x${doc.height} artboard; its pivot is at world (${r(i.pivot.x)}, ${r(i.pivot.y)}). ` +
      "Hint: keep it on the artboard. A group is either placed with x/y and its children drawn around (0,0), or left at (0,0) with children in artboard coords, never both; if its own animation carries it off, check its keyed x/y and its pivot."
    );
  return (
    `${who} has animated rotation or scale, but its pivot at world (${r(i.pivot.x)}, ${r(i.pivot.y)}) lies outside its own world bounds (${span(i.bounds)}, margin ${r(i.margin ?? 0)} px), so it swings around a far point and leaves its place. ` +
    `Hint: use node.setPivot {"id":"${i.nodeId}","originX":..,"originY":..} to put the pivot at the joint (a head's neck, a tail's base), inside the part; in its local coords the part spans ${span(i.localBounds)}.`
  );
}

export function issuesMessage(issues: CheckIssue[], doc: AnimaDocument): string {
  return `The plan ran, but scene checks failed:\n${issues.map((i) => `- ${describe(i, doc)}`).join("\n")}`;
}
