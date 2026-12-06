import { assertSafeStep, PIVOT_MARGIN_MIN, PIVOT_MARGIN_RATIO, resolveRefs, type Plan } from "@raveanima/agent";
import { apply, cameraGroup, clone, createEditor, invert, nodeBounds, worldMatrix, type AnimaDocument, type Editor } from "@raveanima/core";
import { z } from "zod";
import { assertVectorOnly, baseline, hasTracks, sceneProblem, step, type Baseline } from "./gate.js";
import type { LeafInfo } from "./sheet.js";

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
  what: "part" | "pivot" | "delete";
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

function unsafeName(name: string): string | undefined {
  try {
    assertSafeStep(step("node.update", { id: "n0", props: { name } }));
    return undefined;
  } catch (err) {
    return `unsafe part name "${name}": ${(err as Error).message}`;
  }
}

function checkMapping(mapping: Mapping, leaves: LeafInfo[], rejections: Rejection[]): Part[] {
  const known = new Set(leaves.map((l) => l.label));
  const owner = new Map<number, string>();
  const names = new Set<string>();
  const parts: Part[] = [];
  for (const part of mapping.parts) {
    const unknown = part.members.filter((m) => !known.has(m));
    const taken = part.members.filter((m) => owner.has(m));
    const twice = part.members.filter((m, i) => part.members.indexOf(m) !== i);
    const reason = unsafeName(part.name) ?? (names.has(part.name)
      ? `part name "${part.name}" is used twice`
      : unknown.length
        ? `labels ${unknown.join(", ")} do not exist`
        : taken.length
          ? `labels ${taken.map((m) => `${m} (already in "${owner.get(m)}")`).join(", ")} are used twice`
          : twice.length
            ? `labels ${twice.join(", ")} repeat inside the part`
            : undefined);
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
  base: Baseline;
}

function run(trial: Trial, step: Step): void {
  const out = trial.ed.execute(step.command, resolveRefs(step.params, trial.refs)) as { id?: string };
  if (step.ref && out?.id) trial.refs.set(step.ref, out.id);
}

// A unit climbs to its highest ancestor group that holds only this part's leaves, so a part that already
// exists as an imported group is reused rather than wrapped again; a unit inside another stays where it is.
function units(doc: AnimaDocument, ids: string[], partLeaves: Set<string>, partNodes: Set<string>): string[] {
  const camera = cameraGroup(doc)?.id;
  const lift = (id: string): string => {
    const parent = doc.nodes[id]!.parent;
    if (!parent || parent === camera || partNodes.has(id)) return id;
    return leavesUnder(doc, parent).every((l) => partLeaves.has(l)) ? lift(parent) : id;
  };
  const lifted = new Set(ids.map(lift));
  const contained = (id: string): boolean => {
    const parent = doc.nodes[id]!.parent;
    return !!parent && (lifted.has(parent) || contained(parent));
  };
  const out = [...lifted].filter((id) => !contained(id));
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
  const host = us.filter((u) => doc.nodes[u]!.type === "group" && !partNodes.has(u) && u !== cameraGroup(doc)?.id);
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
  if (hasTracks(doc, id, (p) => /^transform\.(rotation|scaleX|scaleY)$/.test(p))) return "the part has rotation or scale tracks, so a new pivot would change their arc; pivot left unchanged";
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

interface Pending {
  leaves: string[];
  children: { node: string; leaves: string[] }[];
}

// Each part is tried on a scratch copy against the same checks as the final apply (gate.ts); a rejected part hands
// its members up to its parent part. Ids are deterministic, so the plan replays identically.
export function translate(doc: AnimaDocument, mapping: Mapping, leaves: LeafInfo[], overlaps: Set<string>): Translation {
  assertVectorOnly(doc);
  const rejections: Rejection[] = [];
  const parts = postOrder(checkMapping(mapping, leaves, rejections), rejections);
  const idOf = new Map(leaves.map((l) => [l.label, l.id]));
  const trial: Trial = { ed: createEditor(clone(doc)), refs: new Map(), base: baseline(doc, overlaps) };
  const attempt = <T>(fn: () => T): T =>
    trial.ed.atomic(() => {
      const out = fn();
      const { problem } = sceneProblem(trial.base, trial.ed.doc);
      if (problem) throw new Error(problem);
      return out;
    });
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
      node = attempt(() => {
        partPlan.forEach((s) => run(trial, s));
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
    try {
      attempt(() => run(trial, pivot.step));
    } catch (err) {
      rejections.push({ part: part.name, what: "pivot", reason: (err as Error).message });
      parts_.push(result);
      continue;
    }
    steps.push(pivot.step);
    parts_.push({ ...result, pivot: { world: part.pivot, local: pivot.local } });
  }
  for (const id of emptiedGroups(doc, trial.ed.doc)) {
    const del = step("node.delete", { ids: [id] });
    try {
      attempt(() => run(trial, del));
      steps.push(del);
    } catch (err) {
      rejections.push({ part: doc.nodes[id]!.name, what: "delete", reason: (err as Error).message });
    }
  }
  return { plan: { steps }, parts: parts_, rejections };
}

// The topmost of a nested run only, since node.delete takes the descendants with it.
function emptiedGroups(before: AnimaDocument, after: AnimaDocument): string[] {
  const empty = (id: string) => {
    const b = before.nodes[id];
    return b?.type === "group" && b.children.length > 0 && !!after.nodes[id] && !leavesUnder(after, id).length && !hasTracks(before, id) && id !== cameraGroup(before)?.id;
  };
  return Object.keys(after.nodes).filter((id) => empty(id) && !(after.nodes[id]!.parent && empty(after.nodes[id]!.parent!)));
}
