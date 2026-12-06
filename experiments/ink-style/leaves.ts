import {
  nodeBounds,
  nodeContours,
  nodePaints,
  paintShows,
  trimContours,
  worldMatrix,
  type AnimaDocument,
  type AnimaNode,
  type Bounds,
} from "@raveanima/core";

// The leaf rule of packages/agent/src/ink-gaps.ts (shownIds), copied because it is not exported: a drawn leaf's box,
// grown by half its stroke, cut by the artboard and its clip masks. A group's own box never counts.
export type Leaf = Exclude<AnimaNode, { type: "group" }>;

const singular = (m: number[]) => Math.abs(m[0]! * m[3]! - m[1]! * m[2]!) < 1e-12;

export function canDraw(frame: AnimaDocument, n: Leaf): boolean {
  if (singular(worldMatrix(frame, n.id))) return false;
  if (n.type === "image") return true;
  if (n.type === "text") return !!n.text.trim() && nodePaints(n).some((p) => paintShows(p.paint));
  if (!nodePaints(n).some((p) => paintShows(p.paint))) return false;
  return trimContours(nodeContours(n), n.trimStart, n.trimEnd, n.trimOffset ?? 0).some((run) => run.length > 0);
}

function paintedBounds(frame: AnimaDocument, n: Leaf, b: Bounds): Bounds {
  if (!n.stroke || n.stroke.width <= 0 || !paintShows(n.stroke.paint)) return b;
  const m = worldMatrix(frame, n.id);
  const px = (n.stroke.width / 2) * Math.hypot(m[0], m[2]);
  const py = (n.stroke.width / 2) * Math.hypot(m[1], m[3]);
  return { x: b.x - px, y: b.y - py, width: b.width + 2 * px, height: b.height + 2 * py };
}

function intersect(a: Bounds, b: Bounds): Bounds | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width >= 0 && height >= 0 ? { x, y, width, height } : null;
}

function visibleBox(frame: AnimaDocument, id: string, b: Bounds): Bounds | null {
  let box = intersect(b, { x: 0, y: 0, width: frame.width, height: frame.height });
  for (let a = frame.nodes[id]?.parent; a && box; a = frame.nodes[a]?.parent) {
    const g = frame.nodes[a]!;
    if (g.type !== "group" || !g.clip || g.children.length < 2) continue;
    const mask = frame.nodes[g.children[0]!];
    if (!mask || mask.type === "group") continue;
    const m = nodeBounds(frame, mask.id);
    box = m && intersect(box, m);
  }
  return box;
}

/** The leaf's shown box in artboard coordinates, or null when it draws nothing in the artboard. */
export function shownBox(frame: AnimaDocument, n: Leaf): Bounds | null {
  if (!canDraw(frame, n)) return null;
  const b = nodeBounds(frame, n.id);
  return b && visibleBox(frame, n.id, paintedBounds(frame, n, b));
}

export function subtree(doc: AnimaDocument, id: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: string) => {
    out.add(n);
    const node = doc.nodes[n];
    if (node?.type === "group") node.children.forEach(visit);
  };
  visit(id);
  return out;
}
