import { isDeepStrictEqual } from "node:util";
import { apply, clone, evaluate, nodeBounds, worldMatrix, type AnimaDocument, type Animation, type Bounds } from "../../packages/core/src/index.js";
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
  const offCanvas = ids.filter((id) => shown(after, id) && frames.every(({ doc }) => isOutside(doc, id))).flatMap((id) => issue("off-canvas", frames[0]!.doc, id, 0) ?? []);
  const offIds = new Set(offCanvas.map((i) => i.nodeId));
  const pivots = ids.filter((id) => pivoting.has(id)).flatMap((id) => pivotIssue(frames[0]!.doc, id) ?? []);
  return [...offCanvas.filter((i) => !ancestors(after, i.nodeId).some((a) => offIds.has(a))), ...pivots];
}

function ancestors(doc: AnimaDocument, id: string): string[] {
  const parent = doc.nodes[id]?.parent;
  return parent ? [parent, ...ancestors(doc, parent)] : [];
}

function shown(doc: AnimaDocument, id: string): boolean {
  return [id, ...ancestors(doc, id)].every((n) => doc.nodes[n]?.visible !== false);
}

function touchedNodes(before: AnimaDocument, after: AnimaDocument): string[] {
  const diff = diffScenes(before, after);
  const fromTracks = [...diff.tracks.added, ...diff.tracks.changed, ...diff.tracks.removed].map((key) => key.split(":")[1]!);
  const retimed = new Set([...diff.animations.added, ...diff.animations.changed.map((a) => a.id)]);
  if (before.activeAnimation !== after.activeAnimation && after.activeAnimation) retimed.add(after.activeAnimation);
  const fromClips = after.animations.filter((a) => retimed.has(a.id)).flatMap((a) => a.tracks.map((t) => t.nodeId));
  const ids = [...diff.nodes.added.map((n) => n.id), ...diff.nodes.changed.map((n) => n.id), ...fromTracks, ...fromClips];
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
  const local = localBounds(doc, id);
  if (!bounds || !local) return undefined;
  const node = doc.nodes[id]!;
  const pivot = apply(worldMatrix(doc, id), node.transform.originX, node.transform.originY);
  return { check, nodeId: id, name: node.name, time, bounds, pivot, localBounds: local };
}

// Measured with the node detached and untransformed, so animated scale or rotation at t=0 cannot hide or inflate it.
function localBounds(doc: AnimaDocument, id: string): Bounds | null {
  const probe = clone(doc);
  const node = probe.nodes[id]!;
  node.parent = null;
  node.transform = { ...node.transform, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, originX: 0, originY: 0 };
  return nodeBounds(probe, id);
}

function pivotIssue(doc: AnimaDocument, id: string): CheckIssue | undefined {
  const i = issue("pivot-outside", doc, id, 0);
  if (!i) return undefined;
  const t = doc.nodes[id]!.transform;
  const margin = Math.max(PIVOT_MARGIN_MIN, PIVOT_MARGIN_RATIO * Math.max(i.localBounds.width, i.localBounds.height));
  return contains(i.localBounds, { x: t.originX, y: t.originY }, margin) ? undefined : { ...i, margin };
}

function isOutside(doc: AnimaDocument, id: string): boolean {
  const b = nodeBounds(doc, id);
  return !!b && (b.x + b.width < 0 || b.y + b.height < 0 || b.x > doc.width || b.y > doc.height);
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
      `${who} is off-canvas for the whole shot: at every sampled time its world bounds (at t=0: ${span(i.bounds)}) lie entirely outside the ${doc.width}x${doc.height} artboard; its pivot is at world (${r(i.pivot.x)}, ${r(i.pivot.y)}). ` +
      "Hint: keep it on the artboard. A group is either placed with x/y and its children drawn around (0,0), or left at (0,0) with children in artboard coords, never both; if its own animation carries it off, check its keyed x/y and its pivot."
    );
  return (
    `${who} has animated rotation or scale, but its pivot (origin ${r(doc.nodes[i.nodeId]?.transform.originX ?? 0)}, ${r(doc.nodes[i.nodeId]?.transform.originY ?? 0)} in local coords; world ${r(i.pivot.x)}, ${r(i.pivot.y)}) lies outside the part (local ${span(i.localBounds)}, margin ${r(i.margin ?? 0)} px), so it swings around a far point and leaves its place. ` +
    `Hint: use node.setPivot {"id":"${i.nodeId}","originX":..,"originY":..} to put the pivot at the joint (a head's neck, a tail's base), inside the part; in its local coords the part spans ${span(i.localBounds)}.`
  );
}

export function issuesMessage(issues: CheckIssue[], doc: AnimaDocument): string {
  return `The plan ran, but scene checks failed:\n${issues.map((i) => `- ${describe(i, doc)}`).join("\n")}`;
}
