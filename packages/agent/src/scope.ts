import type { AnimaDocument } from "@raveanima/core";
import { deepEqual } from "./equal.js";
import { diffScenes } from "./diff.js";

export interface ScopeViolation {
  id: string;
  name: string;
  changes: string[];
}

export function expandScope(doc: AnimaDocument, ids: readonly string[]): string[] {
  const out = new Set<string>();
  const visit = (id: string) => {
    const node = doc.nodes[id];
    if (!node || out.has(id)) return;
    out.add(id);
    if (node.type === "group") node.children.forEach(visit);
  };
  ids.forEach(visit);
  return [...out];
}

// A group's children list also changes when in-scope or new nodes enter or leave it, and when an out-of-scope
// child is deleted or moved (reported on that child); only a reorder among the out-of-scope children that stay counts.
export function scopeViolations(before: AnimaDocument, after: AnimaDocument, scope: readonly string[]): ScopeViolation[] {
  const inScope = new Set(scope);
  const guarded = (id: string) => !inScope.has(id) && id in before.nodes;
  const kept = (children: string[]) => children.filter(guarded);
  const diff = diffScenes(before, after);
  const changes = new Map<string, string[]>();
  const note = (id: string, change: string) => changes.set(id, [...(changes.get(id) ?? []), change]);

  diff.nodes.removed.filter((n) => guarded(n.id)).forEach((n) => note(n.id, "deleted"));
  for (const c of diff.nodes.changed.filter((n) => guarded(n.id))) {
    const b = before.nodes[c.id]!;
    const a = after.nodes[c.id]!;
    const props = c.props.filter((p) => !(p === "children" && b.type === "group" && a.type === "group" && !reordered(kept(b.children), kept(a.children)).length));
    if (props.includes("parent")) note(c.id, "moved to another parent");
    const rest = props.filter((p) => p !== "parent");
    if (rest.length) note(c.id, `changed ${rest.join(", ")}`);
  }
  reordered(kept(before.root), kept(after.root)).forEach((id) => note(id, "restacked"));
  const tracks = [...diff.tracks.added.map((k) => [k, "added"]), ...diff.tracks.changed.map((k) => [k, "changed"]), ...diff.tracks.removed.map((k) => [k, "removed"])];
  for (const [key, verb] of tracks) {
    const [anim, nodeId, prop] = key!.split(":");
    if (guarded(nodeId!)) note(nodeId!, `${prop} track ${verb} in animation ${anim}`);
  }
  return [...changes].map(([id, list]) => ({ id, name: before.nodes[id]!.name, changes: list }));
}

function reordered(before: string[], after: string[]): string[] {
  const b = before.filter((id) => after.includes(id));
  const a = after.filter((id) => before.includes(id));
  if (deepEqual(b, a)) return [];
  const stayed = new Set(longestCommon(b, a));
  return b.filter((id) => !stayed.has(id));
}

function longestCommon(xs: string[], ys: string[]): string[] {
  const len = xs.map(() => ys.map(() => 0));
  const at = (i: number, j: number) => (i < xs.length && j < ys.length ? len[i]![j]! : 0);
  for (let i = xs.length - 1; i >= 0; i--)
    for (let j = ys.length - 1; j >= 0; j--) len[i]![j] = xs[i] === ys[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: string[] = [];
  for (let i = 0, j = 0; i < xs.length && j < ys.length; ) {
    if (xs[i] === ys[j]) (out.push(xs[i]!), i++, j++);
    else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return out;
}

const label = (doc: AnimaDocument, id: string) => `${id} ${JSON.stringify(doc.nodes[id]?.name ?? "")}`;

export function scopeLine(doc: AnimaDocument, scope: readonly string[]): string {
  return `Scope: the user selected nodes, so this request may change only ${scope.map((id) => label(doc, id)).join(", ")}. Every other existing node must stay untouched: do not change, move, reparent, delete or animate it. You may add new nodes.`;
}

export function scopeMessage(violations: ScopeViolation[], doc: AnimaDocument, scope: readonly string[]): string {
  return (
    `The plan changed existing nodes outside the scope:\n${violations.map((v) => `- ${v.id} ${JSON.stringify(v.name)}: ${v.changes.join("; ")}`).join("\n")}\n` +
    `Only ${scope.map((id) => label(doc, id)).join(", ")} may change. Leave every other existing node, its parent and its animation tracks as they are; new nodes are fine.`
  );
}
