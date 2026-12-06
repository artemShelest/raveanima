import { apply, cameraGroup, clone, evaluate, nodeBounds, worldMatrix, type AnimaDocument, type Animation, type Bounds } from "@raveanima/core";
import { deepEqual } from "./equal.js";

const PIVOT_PROPS = new Set(["transform.rotation", "transform.scaleX", "transform.scaleY"]);
export const PIVOT_MARGIN_RATIO = 0.1;
export const PIVOT_MARGIN_MIN = 8;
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
  const existing = new Set(issuesIn(before).map(key));
  return issuesIn(after).filter((i) => !existing.has(key(i)));
}

const key = (i: CheckIssue) => `${i.check}:${i.nodeId}`;

function issuesIn(doc: AnimaDocument): CheckIssue[] {
  const ids = Object.keys(doc.nodes);
  const anim = activeAnimation(doc);
  const frames = sceneSampleTimes(doc).map((t) => evaluate(doc, t));
  const pivoting = new Set(anim?.tracks.filter((t) => PIVOT_PROPS.has(t.prop) && varies(t.keys)).map((t) => t.nodeId));
  const camera = cameraGroup(doc)?.id;
  const uncut = camera ? frames.map((f) => withoutCamera(f, camera)) : frames;
  const offIds = new Set(ids.filter((id) => shown(doc, id) && frames.every((f) => isOutside(f, id)) && (id === camera || uncut.every((f) => isOutside(f, id)))));
  const offCanvas = [...offIds].filter((id) => !ancestors(doc, id).some((a) => offIds.has(a))).flatMap((id) => issue("off-canvas", frames[0]!, id, 0) ?? []);
  const pivots = ids.filter((id) => pivoting.has(id) && id !== camera).flatMap((id) => pivotIssue(frames[0]!, id) ?? []);
  return [...offCanvas, ...pivots];
}

// A camera move may frame a part out for the whole shot (a held close-up); only the camera itself leaving counts.
export function withoutCamera(frame: AnimaDocument, camera: string): AnimaDocument {
  const out = clone(frame);
  const t = out.nodes[camera]!.transform;
  out.nodes[camera]!.transform = { ...t, x: t.originX, y: t.originY, rotation: 0, scaleX: 1, scaleY: 1 };
  return out;
}

function ancestors(doc: AnimaDocument, id: string): string[] {
  const parent = doc.nodes[id]?.parent;
  return parent ? [parent, ...ancestors(doc, parent)] : [];
}

function shown(doc: AnimaDocument, id: string): boolean {
  return [id, ...ancestors(doc, id)].every((n) => doc.nodes[n]?.visible !== false);
}

function activeAnimation(doc: AnimaDocument): Animation | undefined {
  return doc.animations.find((a) => a.id === doc.activeAnimation);
}

/** t = 0 and the active clip's quarters. */
export function sceneSampleTimes(doc: AnimaDocument): number[] {
  const anim = activeAnimation(doc);
  if (!anim || anim.duration <= 0) return [0];
  return Array.from({ length: TIME_SAMPLES + 1 }, (_, i) => (anim.duration * i) / TIME_SAMPLES);
}

function varies(keys: { value: unknown }[]): boolean {
  return keys.some((k) => !deepEqual(k.value, keys[0]!.value));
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
