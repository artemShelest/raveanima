import { applyPlan, diffScenes, PlanError, resolveRefs, type Plan } from "@raveanima/agent";
import { apply, clone, createEditor, invert, nodeBounds, worldMatrix, type AnimaDocument, type Editor } from "@raveanima/core";
import { z } from "zod";
import { leafOrder, pixelDiff, rasterize, type LeafInfo, type PixelDiff, type Raster } from "./sheet.js";

// Antialiasing noise from re-derived local transforms stays far below this; a restack or a moved part does not.
const PIXEL_THRESHOLD = 8;
const PIXEL_BUDGET = 0;
const MATRIX_EPS = 1e-6;
const PIVOT_MARGIN_RATIO = 0.1;
const PIVOT_MARGIN_MIN = 8;

const FLAG_KINDS = ["fused", "missing", "occluded", "split", "other"] as const;

const Part = z.object({
  name: z.string().trim().min(1).max(40),
  members: z.array(z.number().int()),
  parent: z.string().trim(),
  pivot: z.object({ x: z.number().finite(), y: z.number().finite() }),
  note: z.string(),
});

export const Mapping = z.object({
  parts: z.array(Part),
  flags: z.array(z.object({ kind: z.enum(FLAG_KINDS), labels: z.array(z.number().int()), note: z.string() })),
});
export type Mapping = z.infer<typeof Mapping>;
type Part = z.infer<typeof Part>;

// Ollama structured output: every key required, since constrained decoding tends to drop optional ones.
export const MAPPING_FORMAT = {
  type: "object",
  properties: {
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          members: { type: "array", items: { type: "integer" } },
          parent: { type: "string" },
          pivot: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] },
          note: { type: "string" },
        },
        required: ["name", "members", "parent", "pivot", "note"],
      },
    },
    flags: {
      type: "array",
      items: {
        type: "object",
        properties: { kind: { type: "string", enum: FLAG_KINDS }, labels: { type: "array", items: { type: "integer" } }, note: { type: "string" } },
        required: ["kind", "labels", "note"],
      },
    },
  },
  required: ["parts", "flags"],
};

export interface Rejection {
  part: string;
  what: "part" | "pivot";
  reason: string;
}

export interface PartResult {
  name: string;
  node: string;
  how: "renamed" | "grouped" | "regrouped";
  leaves: string[];
  pivot?: { world: { x: number; y: number }; local: { x: number; y: number } };
}

export interface Translation {
  plan: Plan;
  parts: PartResult[];
  rejections: Rejection[];
}

type Step = Plan["steps"][number];

const RECOGNITION_COMMANDS = ["node.update", "node.group", "node.reparent", "node.setPivot", "node.delete"] as const;

export const step = (command: (typeof RECOGNITION_COMMANDS)[number], params: Record<string, unknown>, ref?: string): Step => ({ command, ref, params });

const slug = (name: string, used: Set<string>) => {
  const base = `p_${name.replace(/[^\w-]+/g, "_")}`.slice(0, 40);
  let ref = base;
  for (let i = 2; used.has(ref); i++) ref = `${base}_${i}`;
  used.add(ref);
  return ref;
};

function leavesUnder(doc: AnimaDocument, id: string): string[] {
  const n = doc.nodes[id]!;
  return n.type === "group" ? n.children.flatMap((c) => leavesUnder(doc, c)) : [id];
}

// Children before parents; a part whose parent is unknown or forms a cycle is rejected.
function postOrder(parts: Part[], rejections: Rejection[]): Part[] {
  const byName = new Map(parts.map((p) => [p.name, p]));
  const depth = (p: Part, seen: Set<string>): number => {
    if (!p.parent) return 0;
    const parent = byName.get(p.parent);
    if (!parent) throw new Error(`parent part "${p.parent}" does not exist`);
    if (seen.has(p.parent)) throw new Error(`parent chain loops through "${p.parent}"`);
    return 1 + depth(parent, new Set([...seen, p.name]));
  };
  const ok: { part: Part; depth: number }[] = [];
  for (const part of parts)
    try {
      ok.push({ part, depth: depth(part, new Set([part.name])) });
    } catch (err) {
      rejections.push({ part: part.name, what: "part", reason: (err as Error).message });
    }
  return ok.sort((a, b) => b.depth - a.depth).map((o) => o.part);
}

// Drops unknown labels, repeated labels and repeated part names before anything touches the document.
function checkMapping(mapping: Mapping, leaves: LeafInfo[], rejections: Rejection[]): Part[] {
  const known = new Set(leaves.map((l) => l.label));
  const owner = new Map<number, string>();
  const names = new Set<string>();
  const parts: Part[] = [];
  for (const part of mapping.parts) {
    const unknown = part.members.filter((m) => !known.has(m));
    const taken = part.members.filter((m) => owner.has(m));
    const twice = part.members.filter((m, i) => part.members.indexOf(m) !== i);
    const reason = names.has(part.name)
      ? `part name "${part.name}" is used twice`
      : unknown.length
        ? `labels ${unknown.join(", ")} do not exist`
        : taken.length
          ? `labels ${taken.map((m) => `${m} (already in "${owner.get(m)}")`).join(", ")} are used twice`
          : twice.length
            ? `labels ${twice.join(", ")} repeat inside the part`
            : undefined;
    if (reason) {
      rejections.push({ part: part.name, what: "part", reason });
      continue;
    }
    names.add(part.name);
    part.members.forEach((m) => owner.set(m, part.name));
    parts.push(part);
  }
  return parts;
}

interface Trial {
  ed: Editor;
  refs: Map<string, string>;
  baseline: Raster;
  overlaps: Set<string>;
}

function run(trial: Trial, step: Step): void {
  const out = trial.ed.execute(step.command, resolveRefs(step.params, trial.refs)) as { id?: string };
  if (step.ref && out?.id) trial.refs.set(step.ref, out.id);
}

function restacked(overlaps: Set<string>, after: AnimaDocument): string | undefined {
  const at = new Map(leafOrder(after).map((id, i) => [id, i]));
  const swapped = [...overlaps].map((k) => k.split(" ")).filter(([a, b]) => at.get(a!)! > at.get(b!)!);
  const listed = swapped.slice(0, 4).map(([a, b]) => `${a} would move in front of ${b}`);
  const more = swapped.length > listed.length ? ` and ${swapped.length - listed.length} more` : "";
  return swapped.length ? `restacks overlapping nodes: ${listed.join(", ")}${more}` : undefined;
}

// A unit climbs to its highest ancestor group that holds only this part's leaves, so a part that already
// exists as an imported group is reused rather than wrapped again.
function units(doc: AnimaDocument, ids: string[], partLeaves: Set<string>, partNodes: Set<string>): string[] {
  const lift = (id: string): string => {
    const parent = doc.nodes[id]!.parent;
    if (!parent || partNodes.has(id)) return id;
    return leavesUnder(doc, parent).every((l) => partLeaves.has(l)) ? lift(parent) : id;
  };
  const out = [...new Set(ids.map(lift))];
  const order = new Map<string, number>();
  let k = 0;
  const visit = (id: string) => {
    order.set(id, k++);
    const n = doc.nodes[id]!;
    if (n.type === "group") n.children.forEach(visit);
  };
  doc.root.forEach(visit);
  return out.sort((a, b) => order.get(a)! - order.get(b)!);
}

function partSteps(doc: AnimaDocument, name: string, ref: string, us: string[], partNodes: Set<string>): { steps: Step[]; node: string; how: PartResult["how"] } {
  const host = us.filter((u) => doc.nodes[u]!.type === "group" && !partNodes.has(u));
  if (us.length === 1) return { steps: doc.nodes[us[0]!]!.name === name ? [] : [step("node.update", { id: us[0]!, props: { name } })], node: us[0]!, how: "renamed" };
  if (host.length === 1) {
    const g = host[0]!;
    const at = us.indexOf(g);
    const below = us.slice(0, at).map((id, i) => step("node.reparent", { id, parent: g, index: i }));
    const above = us.slice(at + 1).map((id) => step("node.reparent", { id, parent: g }));
    const rename = doc.nodes[g]!.name === name ? [] : [step("node.update", { id: g, props: { name } })];
    return { steps: [...below, ...above, ...rename], node: g, how: "regrouped" };
  }
  return { steps: [step("node.group", { ids: us, name }, ref)], node: `$${ref}`, how: "grouped" };
}

function pivotStep(doc: AnimaDocument, id: string, token: string, world: { x: number; y: number }): { step: Step; local: { x: number; y: number } } | string {
  const b = nodeBounds(doc, id);
  if (!b) return "part has no bounds";
  const margin = Math.max(PIVOT_MARGIN_MIN, PIVOT_MARGIN_RATIO * Math.max(b.width, b.height));
  const r = Math.round;
  if (world.x < b.x - margin || world.x > b.x + b.width + margin || world.y < b.y - margin || world.y > b.y + b.height + margin)
    return `pivot (${r(world.x)}, ${r(world.y)}) is outside the part (x ${r(b.x)}..${r(b.x + b.width)}, y ${r(b.y)}..${r(b.y + b.height)}, margin ${r(margin)}); pivot left unchanged`;
  const p = apply(invert(worldMatrix(doc, id)), world.x, world.y);
  const local = { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
  return { step: step("node.setPivot", { id: token, originX: local.x, originY: local.y }), local };
}

function tokenize(value: unknown, tokens: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return tokens.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => tokenize(v, tokens));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tokenize(v, tokens)]));
  return value;
}

function stackingProblem(trial: Trial): string | undefined {
  const order = restacked(trial.overlaps, trial.ed.doc);
  if (order) return `${order} (the members interleave with them in draw order)`;
  const d = pixelDiff(trial.baseline, rasterize(trial.ed.doc), PIXEL_THRESHOLD);
  return d.differing > PIXEL_BUDGET ? `render changes (${d.differing} px differ by more than ${PIXEL_THRESHOLD})` : undefined;
}

interface Pending {
  leaves: string[];
  children: { node: string; leaves: string[] }[];
}

// Each part is tried on a scratch copy and kept only if overlapping leaves keep their front/back order and the
// render stays unchanged; a rejected part hands its members up to its parent part. Ids are deterministic, so the
// plan replays identically.
export function translate(doc: AnimaDocument, mapping: Mapping, leaves: LeafInfo[], overlaps: Set<string>): Translation {
  const rejections: Rejection[] = [];
  const parts = postOrder(checkMapping(mapping, leaves, rejections), rejections);
  const idOf = new Map(leaves.map((l) => [l.label, l.id]));
  const trial: Trial = { ed: createEditor(clone(doc)), refs: new Map(), baseline: rasterize(doc), overlaps };
  const tokens = new Map<string, string>();
  const usedRefs = new Set<string>();
  const pending = new Map<string, Pending>();
  const pend = (name: string) => pending.get(name) ?? (pending.set(name, { leaves: [], children: [] }), pending.get(name)!);
  const partNodes = new Set<string>();
  const steps: Step[] = [];
  const results: (PartResult & { part: Part })[] = [];

  for (const part of parts) {
    const own = pend(part.name);
    const direct = [...part.members.map((m) => idOf.get(m)!), ...own.leaves];
    const all = new Set([...direct, ...own.children.flatMap((c) => c.leaves)]);
    const handUp = (reason: string) => {
      rejections.push({ part: part.name, what: "part", reason });
      if (!part.parent) return;
      pend(part.parent).leaves.push(...direct);
      pend(part.parent).children.push(...own.children);
    };
    if (!all.size) {
      handUp("part has no members");
      continue;
    }
    const us = units(trial.ed.doc, [...direct, ...own.children.map((c) => c.node)], all, partNodes);
    if (us.length === 1 && partNodes.has(us[0]!)) {
      handUp(`same nodes as child part ${trial.ed.doc.nodes[us[0]!]!.name}`);
      continue;
    }
    const ref = slug(part.name, usedRefs);
    const made = partSteps(trial.ed.doc, part.name, ref, us, partNodes);
    const partPlan = made.steps.map((s) => tokenize(s, tokens) as Step);
    let node: string;
    try {
      node = trial.ed.atomic(() => {
        partPlan.forEach((s) => run(trial, s));
        const problem = stackingProblem(trial);
        if (problem) throw new Error(problem);
        return made.how === "grouped" ? trial.refs.get(ref)! : made.node;
      });
    } catch (err) {
      trial.refs.delete(ref);
      handUp((err as Error).message);
      continue;
    }
    if (made.how === "grouped") tokens.set(node, `$${ref}`);
    partNodes.add(node);
    steps.push(...partPlan);
    results.push({ part, name: part.name, node, how: made.how, leaves: [...all] });
    if (part.parent) pend(part.parent).children.push({ node, leaves: [...all] });
  }

  const parts_: PartResult[] = [];
  for (const { part, ...result } of results) {
    const pivot = pivotStep(trial.ed.doc, result.node, tokens.get(result.node) ?? result.node, part.pivot);
    if (typeof pivot === "string") {
      rejections.push({ part: part.name, what: "pivot", reason: pivot });
      parts_.push(result);
      continue;
    }
    run(trial, pivot.step);
    steps.push(pivot.step);
    parts_.push({ ...result, pivot: { world: part.pivot, local: pivot.local } });
  }
  const deletes = emptiedGroups(doc, trial.ed.doc).map((id) => step("node.delete", { ids: [id] }));
  deletes.forEach((s) => run(trial, s));
  return { plan: { steps: [...steps, ...deletes] }, parts: parts_, rejections };
}

const animated = (doc: AnimaDocument, id: string) => doc.animations.some((a) => a.tracks.some((t) => t.nodeId === id));

// Groups that had children before and hold no shape after regrouping; the topmost of a nested run only, since
// node.delete takes the descendants with it. A group with tracks stays.
function emptiedGroups(before: AnimaDocument, after: AnimaDocument): string[] {
  const empty = (id: string) => {
    const b = before.nodes[id];
    return b?.type === "group" && b.children.length > 0 && !!after.nodes[id] && !leavesUnder(after, id).length && !animated(before, id);
  };
  return Object.keys(after.nodes).filter((id) => empty(id) && !(after.nodes[id]!.parent && empty(after.nodes[id]!.parent!)));
}

// A deleted node must be a group the plan emptied: it had children, none of its shapes went with it (a deleted
// shape is reported on its own), and no track named it.
function deletionProblem(before: AnimaDocument, id: string): string | undefined {
  const n = before.nodes[id]!;
  if (n.type !== "group") return `${id} "${n.name}" was deleted and is not a group`;
  if (!n.children.length) return `${id} "${n.name}" was deleted but was already empty`;
  if (animated(before, id)) return `${id} "${n.name}" was deleted but has tracks`;
  return undefined;
}

export interface Validation {
  ok: boolean;
  error?: string;
  render: PixelDiff;
  unchangedOnReject?: boolean;
  undo?: { steps: number; undoRestores: boolean; redoRestores: boolean };
  deletedGroups?: string[];
}

const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= MATRIX_EPS * Math.max(1, Math.abs(v)));

const ALLOWED_REFERENCED = /^(name|parent|transform\.\w+)$/;
const ALLOWED_TRACK_PROPS = new Set(["transform.x", "transform.y", "transform.originX", "transform.originY"]);

function stringsIn(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => stringsIn(v, out));
  return out;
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
  return problems;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Stacking of overlapping leaves, world transforms, the render, deletions and unrelated nodes are checked inside
// the atomic apply, so any failure rolls the whole plan back. An accepted plan must be exactly one undo step.
export function applyRecognition(ed: Editor, plan: Plan, overlaps: Set<string>): Validation {
  const foreign = plan.steps.find((s) => !(RECOGNITION_COMMANDS as readonly string[]).includes(s.command));
  if (foreign) throw new Error(`recognition plans use only ${RECOGNITION_COMMANDS.join(", ")}; got ${foreign.command}`);
  const beforeRender = rasterize(ed.doc);
  const beforeDoc = clone(ed.doc);
  const beforeHistory = ed.history();
  const order = leafOrder(ed.doc);
  let render: PixelDiff = { differing: 0, maxChannel: 0 };
  const accept = (before: AnimaDocument) => {
    const after = ed.doc;
    const lost = order.filter((id) => !after.nodes[id]);
    if (lost.length) throw new PlanError("check", `shapes deleted: ${lost.join(", ")}; only groups the plan empties may be deleted`);
    const restack = restacked(overlaps, after);
    if (restack) throw new PlanError("check", restack);
    const moved = order.filter((id) => !near(worldMatrix(before, id), worldMatrix(after, id)));
    if (moved.length) throw new PlanError("check", `world transform changed for ${moved.join(", ")}`);
    render = pixelDiff(beforeRender, rasterize(after), PIXEL_THRESHOLD);
    if (render.differing > PIXEL_BUDGET) throw new PlanError("check", `render changed: ${render.differing} px differ by more than ${PIXEL_THRESHOLD}`);
    const problems = unrelatedChanges(before, after, plan);
    if (problems.length) throw new PlanError("check", `unrelated changes: ${problems.join("; ")}`);
  };
  const { error } = applyPlan(ed, plan, `recognize-${Math.random().toString(36).slice(2)}`, accept);
  if (error) return { ok: false, error: `${error.stage}: ${error.message}`, render, unchangedOnReject: same(ed.doc, beforeDoc) && same(ed.history(), beforeHistory) };
  const afterDoc = clone(ed.doc);
  const deletedGroups = Object.values(beforeDoc.nodes).filter((n) => !afterDoc.nodes[n.id]).map((n) => `${n.id} "${n.name}"`);
  const steps = ed.history().undo.length - beforeHistory.undo.length;
  ed.undo();
  const undoRestores = same(ed.doc, beforeDoc);
  ed.redo();
  return { ok: true, render, undo: { steps, undoRestores, redoRestores: same(ed.doc, afterDoc) }, deletedGroups };
}

