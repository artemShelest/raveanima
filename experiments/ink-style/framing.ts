import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sceneSampleTimes } from "@raveanima/agent";
import {
  drawnNodes,
  evaluateFrame,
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
import { readDocument } from "../../packages/headless/src/io.js";

// Usage: npx tsx experiments/ink-style/framing.ts <out dir>. Per case: at how many scene-check sample times the
// subject (initial) and each node the follow-up added (with its descendants) show in the artboard, camera applied
// (no camera exemption). Groups are never judged by their own box (the union of their children, hidden ones
// included); each drawn leaf under them is, by the leaf rule of packages/agent/src/ink-gaps.ts (shownIds), copied
// here because it is not exported. A document without an active animation has one sample, so the denominator
// shows it.
type Leaf = Exclude<AnimaNode, { type: "group" }>;

const singular = (m: number[]) => Math.abs(m[0]! * m[3]! - m[1]! * m[2]!) < 1e-12;

function canDraw(frame: AnimaDocument, n: Leaf): boolean {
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

function inFrame(doc: AnimaDocument, ids: ReadonlySet<string>): string {
  const times = sceneSampleTimes(doc);
  const shown = times.filter((t) => {
    const f = evaluateFrame(doc, t);
    return drawnNodes(f).some(({ node: n }) => {
      if (!ids.has(n.id) || n.type === "group" || !canDraw(f, n)) return false;
      const b = nodeBounds(f, n.id);
      return !!b && !!visibleBox(f, n.id, paintedBounds(f, n, b));
    });
  });
  return `${shown.length}/${times.length}`;
}

function cameraKeys(doc: AnimaDocument): string {
  if (!doc.camera) return "no camera";
  const anim = doc.animations.find((a) => a.id === doc.activeAnimation);
  const track = anim?.tracks.find((t) => t.nodeId === doc.camera && t.prop === "transform.x");
  return track ? track.keys.map((k) => `${k.time}s ${String(k.value)}`).join(", ") : `not keyed (x ${doc.nodes[doc.camera]!.transform.x})`;
}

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

const out = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
for (const name of readdirSync(out).sort()) {
  const dir = join(out, name);
  if (!existsSync(join(dir, "case.json")) || !existsSync(join(dir, "initial.anima"))) continue;
  const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as { selected?: { id: string; name: string; fallback?: true } };
  const initial = readDocument(join(dir, "initial.anima"));
  const subject = c.selected ? inFrame(initial, subtree(initial, c.selected.id)) : "-";
  let detail = "not run";
  if (existsSync(join(dir, "followup.anima"))) {
    const follow = readDocument(join(dir, "followup.anima"));
    const added = new Set(Object.keys(follow.nodes).filter((id) => !initial.nodes[id]));
    const roots = [...added].filter((id) => !added.has(follow.nodes[id]!.parent ?? ""));
    detail = roots.length ? roots.map((id) => `${JSON.stringify(follow.nodes[id]!.name)} ${inFrame(follow, subtree(follow, id))}`).join(", ") : "no node added";
  }
  const who = c.selected ? `${c.selected.id} ${JSON.stringify(c.selected.name)}${c.selected.fallback ? " (fallback)" : ""}` : "-";
  rows.push(`| ${name} | ${who} | ${subject} | ${detail} | ${cameraKeys(initial)} |`);
}
const head = ["| case | subject | subject in frame (initial) | follow-up additions in frame, per added node | camera x keys (initial) |", "|---|---|---|---|---|"];
process.stdout.write([...head, ...rows].join("\n") + "\n");
