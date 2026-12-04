import { isDeepStrictEqual } from "node:util";
import type { AnimaDocument, AnimaNode } from "../../packages/core/src/index.js";

export interface NodeRef {
  id: string;
  name: string;
  type: string;
}

export interface SceneDiff {
  doc: string[];
  nodes: { added: NodeRef[]; removed: NodeRef[]; changed: (NodeRef & { props: string[] })[] };
  animations: { added: string[]; removed: string[]; changed: { id: string; props: string[] }[] };
  tracks: { added: string[]; removed: string[]; changed: string[] };
}

export function diffScenes(before: AnimaDocument, after: AnimaDocument): SceneDiff {
  return {
    doc: changedPaths(withoutCollections(before), withoutCollections(after)),
    nodes: diffNodes(before.nodes, after.nodes),
    animations: diffAnimations(before, after),
    tracks: diffTracks(before, after),
  };
}

function withoutCollections({ nodes: _n, animations: _a, ...rest }: AnimaDocument): object {
  return rest;
}

function ref(n: AnimaNode): NodeRef {
  return { id: n.id, name: n.name, type: n.type };
}

function keyDiff<T>(before: Map<string, T>, after: Map<string, T>) {
  const keys = (m: Map<string, T>) => [...m.keys()].sort();
  return {
    added: keys(after).filter((k) => !before.has(k)),
    removed: keys(before).filter((k) => !after.has(k)),
    kept: keys(after).filter((k) => before.has(k)),
  };
}

function diffNodes(before: Record<string, AnimaNode>, after: Record<string, AnimaNode>): SceneDiff["nodes"] {
  const b = new Map(Object.entries(before));
  const a = new Map(Object.entries(after));
  const { added, removed, kept } = keyDiff(b, a);
  const changed = kept
    .map((id) => ({ ...ref(a.get(id)!), props: changedPaths(b.get(id)!, a.get(id)!) }))
    .filter((c) => c.props.length > 0);
  return { added: added.map((id) => ref(a.get(id)!)), removed: removed.map((id) => ref(b.get(id)!)), changed };
}

function diffAnimations(before: AnimaDocument, after: AnimaDocument): SceneDiff["animations"] {
  const settings = (doc: AnimaDocument) => new Map(doc.animations.map(({ tracks: _t, ...rest }) => [rest.id, rest]));
  const b = settings(before);
  const a = settings(after);
  const { added, removed, kept } = keyDiff(b, a);
  const changed = kept.map((id) => ({ id, props: changedPaths(b.get(id)!, a.get(id)!) })).filter((c) => c.props.length > 0);
  return { added, removed, changed };
}

function diffTracks(before: AnimaDocument, after: AnimaDocument): SceneDiff["tracks"] {
  const tracks = (doc: AnimaDocument) => new Map<string, unknown>(doc.animations.flatMap((anim) => anim.tracks.map((t) => [`${anim.id}:${t.nodeId}:${t.prop}`, t.keys] as const)));
  const b = tracks(before);
  const a = tracks(after);
  const { added, removed, kept } = keyDiff(b, a);
  return { added, removed, changed: kept.filter((k) => !isDeepStrictEqual(b.get(k), a.get(k))) };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function changedPaths(before: unknown, after: unknown, prefix = ""): string[] {
  if (!isPlainObject(before) || !isPlainObject(after)) return isDeepStrictEqual(before, after) ? [] : [prefix || "(value)"];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys.flatMap((k) => changedPaths(before[k], after[k], prefix ? `${prefix}.${k}` : k));
}
