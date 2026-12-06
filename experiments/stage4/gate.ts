import { applyPlan, diffScenes, PlanError, type Plan } from "@raveanima/agent";
import { cameraGroup, clone, worldMatrix, type AnimaDocument, type Editor } from "@raveanima/core";
import { leafOrder, pixelDiff, rasterize, type PixelDiff, type Raster } from "./sheet.js";

// Antialiasing noise from re-derived local transforms stays far below this; a restack or a moved part does not.
const PIXEL_THRESHOLD = 8;
const PIXEL_BUDGET = 0;
const MATRIX_EPS = 1e-6;
const MOTION_PROPS = /^(transform\.|opacity$|visible$)/;
const ARC_PROPS = new Set(["transform.rotation", "transform.scaleX", "transform.scaleY"]);
const ALLOWED_REFERENCED = /^(name|parent|transform\.\w+)$/;
const ALLOWED_TRACK_PROPS = new Set(["transform.x", "transform.y", "transform.originX", "transform.originY"]);

export const RECOGNITION_COMMANDS = ["node.update", "node.group", "node.reparent", "node.setPivot", "node.delete"] as const;

type Step = Plan["steps"][number];

export const step = (command: (typeof RECOGNITION_COMMANDS)[number], params: Record<string, unknown>, ref?: string): Step => ({ command, ref, params });

export function assertVectorOnly(doc: AnimaDocument): void {
  const other = Object.values(doc.nodes).find((n) => n.type === "image" || n.type === "text");
  if (other) throw new Error(`recognition handles shape and group nodes only; ${other.id} is ${other.type}`);
}

export const hasTracks = (doc: AnimaDocument, id: string, props: (prop: string) => boolean = () => true): boolean =>
  doc.animations.some((a) => a.tracks.some((t) => t.nodeId === id && props(t.prop)));

const chain = (doc: AnimaDocument, id: string): string[] => {
  const parent = doc.nodes[id]?.parent;
  return parent ? [id, ...chain(doc, parent)] : [id];
};

// keepWorld rewrites a moved node's rest transform, never its tracks, and the motion of the old and new
// ancestors no longer composes the same way.
function animatedMove(before: AnimaDocument, after: AnimaDocument, id: string): string | undefined {
  const moving = [...chain(before, id), ...chain(after, id)].find((n) => before.nodes[n] && hasTracks(before, n, (p) => MOTION_PROPS.test(p)));
  return moving && `${id} would move between groups while ${moving} "${before.nodes[moving]!.name}" is animated`;
}

function look(doc: AnimaDocument, id: string): string {
  const nodes = chain(doc, id).map((n) => doc.nodes[n]!);
  const effects = nodes.slice(1).flatMap((n) => (n.blur || n.shadow ? [[n.blur, n.shadow]] : []));
  // Masks by id, not by look: two masks that coincide at rest can move apart later.
  const masks = nodes.slice(1).flatMap((g, i) => (g.type === "group" && g.clip && g.children.length > 1 ? [`${g.children[0]}${g.children[0] === nodes[i]!.id ? " (self)" : ""}`] : []));
  return JSON.stringify([nodes.every((n) => n.visible), +nodes.reduce((o, n) => o * n.opacity, 1).toFixed(6), effects, masks]);
}

function restacked(overlaps: Set<string>, after: AnimaDocument): string | undefined {
  const at = new Map(leafOrder(after).map((id, i) => [id, i]));
  const swapped = [...overlaps].map((k) => k.split(" ")).filter(([a, b]) => at.get(a!)! > at.get(b!)!);
  const listed = swapped.slice(0, 4).map(([a, b]) => `${a} would move in front of ${b}`);
  const more = swapped.length > listed.length ? ` and ${swapped.length - listed.length} more` : "";
  return swapped.length ? `restacks overlapping nodes: ${listed.join(", ")}${more}` : undefined;
}

const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= MATRIX_EPS * Math.max(1, Math.abs(v)));

export interface Baseline {
  doc: AnimaDocument;
  render: Raster;
  overlaps: Set<string>;
}

export function baseline(doc: AnimaDocument, overlaps: Set<string>): Baseline {
  return { doc: clone(doc), render: rasterize(doc), overlaps };
}

export function sceneProblem(base: Baseline, after: AnimaDocument): { problem?: string; render?: PixelDiff } {
  const before = base.doc;
  const leaves = leafOrder(before);
  const lost = leaves.filter((id) => !after.nodes[id]);
  if (lost.length) return { problem: `shapes deleted: ${lost.join(", ")}; only groups the plan empties may be deleted` };
  const restack = restacked(base.overlaps, after);
  if (restack) return { problem: restack };
  const moved = leaves.filter((id) => !near(worldMatrix(before, id), worldMatrix(after, id)));
  if (moved.length) return { problem: `world transform changed for ${moved.join(", ")}` };
  const unmasked = clipMaskProblem(before, after);
  if (unmasked) return { problem: unmasked };
  const restyled = leaves.filter((id) => look(before, id) !== look(after, id));
  if (restyled.length) return { problem: `effective visibility, opacity, group effects or clip masks changed for ${restyled.join(", ")}` };
  const reparented = Object.keys(before.nodes).filter((id) => after.nodes[id] && after.nodes[id]!.parent !== before.nodes[id]!.parent);
  const animated = reparented.map((id) => animatedMove(before, after, id)).find(Boolean);
  if (animated) return { problem: animated };
  const camera = cameraGroup(before);
  if (camera) {
    const now = after.nodes[camera.id];
    const strip = (n: object) => JSON.stringify({ ...n, children: undefined });
    if (!now || strip(camera) !== strip(now)) return { problem: `camera ${camera.id} would change; it is never regrouped, renamed, pivoted or deleted` };
  }
  const render = pixelDiff(base.render, rasterize(after), PIXEL_THRESHOLD);
  if (render.differing > PIXEL_BUDGET) return { problem: `render changed: ${render.differing} px differ by more than ${PIXEL_THRESHOLD}`, render };
  return { render };
}

// The renderer clips a group to its first child only while that child is a shape and has siblings, so the rest
// pose can look the same after the mask is grouped or displaced while later motion escapes the clip.
function clipMaskProblem(before: AnimaDocument, after: AnimaDocument): string | undefined {
  for (const g of Object.values(before.nodes)) {
    if (g.type !== "group" || !g.clip || !g.children.length) continue;
    const now = after.nodes[g.id];
    const mask = g.children[0]!;
    const kept =
      now?.type === "group" && now.clip && now.children[0] === mask && after.nodes[mask]?.type === before.nodes[mask]!.type && now.children.length > 1 === g.children.length > 1;
    if (!kept) return `clip group ${g.id} "${g.name}" would lose its mask ${mask}: its first child must stay in place`;
  }
  return undefined;
}

function stringsIn(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => stringsIn(v, out));
  return out;
}

function deletionProblem(before: AnimaDocument, id: string): string | undefined {
  const n = before.nodes[id]!;
  if (n.type !== "group") return `${id} "${n.name}" was deleted and is not a group`;
  if (!n.children.length) return `${id} "${n.name}" was deleted but was already empty`;
  if (hasTracks(before, id)) return `${id} "${n.name}" was deleted but has tracks`;
  return undefined;
}

function unrelatedChanges(before: AnimaDocument, after: AnimaDocument, plan: Plan): string[] {
  const touched = stringsIn(plan.steps.map((s) => s.params));
  const pivoted = stringsIn(plan.steps.filter((s) => s.command === "node.setPivot").map((s) => s.params.id));
  const d = diffScenes(before, after);
  const problems: string[] = [];
  d.doc.filter((p) => p !== "seq" && p !== "root").forEach((p) => problems.push(`document ${p} changed`));
  d.nodes.removed.forEach((n) => {
    const problem = deletionProblem(before, n.id);
    if (problem) problems.push(problem);
  });
  d.nodes.added.filter((n) => after.nodes[n.id]!.type !== "group").forEach((n) => problems.push(`${n.id} was added and is not a group`));
  for (const c of d.nodes.changed) {
    const bad = c.props.filter((p) => !(touched.has(c.id) && ALLOWED_REFERENCED.test(p)) && !(p === "children" && before.nodes[c.id]!.type === "group"));
    if (bad.length) problems.push(`${c.id} "${c.name}" changed ${bad.join(", ")}`);
  }
  if (d.animations.added.length + d.animations.removed.length + d.animations.changed.length) problems.push("animations changed");
  for (const key of [...d.tracks.added, ...d.tracks.removed, ...d.tracks.changed]) {
    const [, id, prop] = key.split(":");
    if (!pivoted.has(id!) || !ALLOWED_TRACK_PROPS.has(prop!)) problems.push(`track ${key} changed`);
  }
  [...pivoted].filter((id) => before.nodes[id] && hasTracks(before, id, (p) => ARC_PROPS.has(p))).forEach((id) => problems.push(`${id} has rotation or scale tracks, so a new pivot would change their arc`));
  return problems;
}

export interface Validation {
  ok: boolean;
  error?: string;
  render?: PixelDiff;
  unchangedOnReject?: boolean;
  undo?: { steps: number; undoRestores: boolean; redoRestores: boolean };
  deletedGroups?: string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function applyRecognition(ed: Editor, plan: Plan, overlaps: Set<string>): Validation {
  assertVectorOnly(ed.doc);
  const foreign = plan.steps.find((s) => !(RECOGNITION_COMMANDS as readonly string[]).includes(s.command));
  if (foreign) throw new Error(`recognition plans use only ${RECOGNITION_COMMANDS.join(", ")}; got ${foreign.command}`);
  const base = baseline(ed.doc, overlaps);
  const beforeHistory = ed.history();
  let render: PixelDiff | undefined;
  const accept = (before: AnimaDocument) => {
    const checked = sceneProblem(base, ed.doc);
    render = checked.render;
    if (checked.problem) throw new PlanError("check", checked.problem);
    const problems = unrelatedChanges(before, ed.doc, plan);
    if (problems.length) throw new PlanError("check", `unrelated changes: ${problems.join("; ")}`);
  };
  const { error } = applyPlan(ed, plan, `recognize-${Math.random().toString(36).slice(2)}`, accept);
  if (error) return { ok: false, error: `${error.stage}: ${error.message}`, render, unchangedOnReject: same(ed.doc, base.doc) && same(ed.history(), beforeHistory) };
  const afterDoc = clone(ed.doc);
  const deletedGroups = Object.values(base.doc.nodes).filter((n) => !afterDoc.nodes[n.id]).map((n) => `${n.id} "${n.name}"`);
  const steps = ed.history().undo.length - beforeHistory.undo.length;
  ed.undo();
  const undoRestores = same(ed.doc, base.doc);
  ed.redo();
  return { ok: true, render, undo: { steps, undoRestores, redoRestores: same(ed.doc, afterDoc) }, deletedGroups };
}
