import { apply, cameraGroup, drawnNodes, evaluateFrame, invert, nodeBounds, nodeContours, nodePaints, paintShows, trimContours, worldMatrix, type AnimaDocument, type AnimaNode, type Bounds } from "@raveanima/core";
import { sceneSampleTimes, withoutCamera } from "./checks.js";

// Rule and its limits: experiments/stage0/README.md#ink-style.
export interface InkGap {
  kind: "empty" | "unseen";
  added: string[];
  blankScene: boolean;
}

type Leaf = Exclude<AnimaNode, { type: "group" }>;

const artboard = (doc: AnimaDocument): Bounds => ({ x: 0, y: 0, width: doc.width, height: doc.height });
const sampleFrames = (doc: AnimaDocument) => sceneSampleTimes(doc).map((t) => evaluateFrame(doc, t));
const singular = (m: number[]) => Math.abs(m[0]! * m[3]! - m[1]! * m[2]!) < 1e-12;
const blankText = (n: AnimaNode) => n.type === "text" && !n.text.trim();
const paints = (n: Leaf) => n.type === "image" || (!blankText(n) && nodePaints(n).some((p) => paintShows(p.paint)));

function hasSegment(n: Leaf): boolean {
  if (n.type === "image" || n.type === "text") return true;
  return trimContours(nodeContours(n), n.trimStart, n.trimEnd, n.trimOffset ?? 0).some((run) => run.length > 0);
}

function emptyLeafCause(frame: AnimaDocument, n: Leaf): string | null {
  if (singular(worldMatrix(frame, n.id))) return "a zero scale on it or an ancestor collapses it";
  if (blankText(n)) return "its text is blank";
  if (!paints(n)) return "it sets no visible fill or stroke";
  if (hasSegment(n)) return null;
  return nodeContours(n).some((c) => c.points.length > 1 || c.closed) ? "its trim window leaves nothing" : "its path is a single point, which draws nothing";
}

function leavesUnder(doc: AnimaDocument, id: string): Leaf[] {
  const n = doc.nodes[id];
  if (!n) return [];
  return n.type === "group" ? n.children.flatMap((c) => leavesUnder(doc, c)) : [n];
}

/** Why the node draws nothing at this frame, or null when it can draw; visibility and placement are not judged. */
function emptyCause(frame: AnimaDocument, id: string): string | null {
  const n = frame.nodes[id];
  if (!n) return "it is missing";
  if (n.type !== "group") return emptyLeafCause(frame, n);
  const leaves = leavesUnder(frame, id);
  if (!leaves.length) return "an empty group draws nothing; add its shapes and paths inside it";
  const causes = leaves.map((l) => emptyLeafCause(frame, l));
  return causes.every(Boolean) ? `nothing inside it draws (${causes[0]})` : null;
}

function everEmpty(frames: AnimaDocument[], id: string): string | null {
  const causes = frames.map((f) => emptyCause(f, id));
  return causes.every(Boolean) ? causes[0]! : null;
}

function ancestors(doc: AnimaDocument, id: string): string[] {
  const parent = doc.nodes[id]?.parent;
  return parent ? [parent, ...ancestors(doc, parent)] : [];
}

// Half the stroke width, through the world matrix: x reach is |(a, c)|, y reach |(b, d)|.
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

const isClip = (n: AnimaNode | undefined) => n?.type === "group" && n.clip && n.children.length > 1;

function visibleBox(frame: AnimaDocument, id: string, b: Bounds): Bounds | null {
  return ancestors(frame, id).reduce<Bounds | null>((box, a) => {
    const g = frame.nodes[a]!;
    if (!box || g.type !== "group" || !isClip(g)) return box;
    const mask = frame.nodes[g.children[0]!];
    if (!mask || mask.type === "group") return box;
    const m = nodeBounds(frame, mask.id);
    return m && intersect(box, m);
  }, intersect(b, artboard(frame)));
}

// A camera move may frame a part out on purpose (a later shot), as in checks.ts, so the uncut view counts too.
function views(frame: AnimaDocument): AnimaDocument[] {
  const camera = cameraGroup(frame)?.id;
  return camera ? [frame, withoutCamera(frame, camera)] : [frame];
}

/** The leaf's painted box cut by the artboard and its clip masks' boxes, or null when it draws nothing there. */
export function shownBox(frame: AnimaDocument, n: Leaf): Bounds | null {
  if (emptyLeafCause(frame, n)) return null;
  const contour = nodeBounds(frame, n.id);
  return contour && visibleBox(frame, n.id, paintedBounds(frame, n, contour));
}

function shownIds(frames: AnimaDocument[]): Set<string> {
  const shown = new Set<string>();
  for (const frame of frames.flatMap(views))
    for (const { node: n } of drawnNodes(frame)) if (n.type !== "group" && shownBox(frame, n)) shown.add(n.id);
  return shown;
}

const canDrawAny = (frames: AnimaDocument[], ids: string[]) => ids.some((id) => !everEmpty(frames, id));

// Only a plan that adds nodes can have a gap, so an edit that moves or deletes things never does.
export function inkGaps(before: AnimaDocument, after: AnimaDocument): InkGap[] {
  const added = Object.keys(after.nodes).filter((id) => !before.nodes[id]);
  if (!added.length) return [];
  const fresh = new Set(added);
  const frames = sampleFrames(after);
  const blankScene = !canDrawAny(sampleFrames(before), before.root);
  const roots = added.filter((id) => !fresh.has(after.nodes[id]!.parent ?? ""));
  if (!canDrawAny(frames, roots)) return [{ kind: "empty", added, blankScene }];
  const shown = shownIds(frames);
  if ([...shown].some((id) => [id, ...ancestors(after, id)].some((a) => fresh.has(a)))) return [];
  return [{ kind: "unseen", added, blankScene }];
}

const MAX_LISTED = 6;
const r = Math.round;
const span = (b: Bounds) => `x ${r(b.x)}..${r(b.x + b.width)}, y ${r(b.y)}..${r(b.y + b.height)}`;
const overlaps = (a: Bounds, b: Bounds) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

function localArtboard(frame: AnimaDocument, parent: string): Bounds | null {
  const world = worldMatrix(frame, parent);
  if (singular(world)) return null;
  const local = invert(world);
  const { width: w, height: h } = frame;
  const pts = [apply(local, 0, 0), apply(local, w, 0), apply(local, 0, h), apply(local, w, h)];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

function reason(doc: AnimaDocument, frames: AnimaDocument[], parent: string | null, roots: string[], who: (id: string) => string): string {
  const causes = roots.map((id) => everEmpty(frames, id));
  if (causes.every(Boolean)) return [...new Set(causes)].join("; ") + ".";
  const live = roots.filter((_, i) => !causes[i]);
  const drawn = (id: string) => frames.some((f) => drawnNodes(f).some((d) => d.node.id === id));
  const hidden = "(visible false or opacity 0, on it or an ancestor) at every sample";
  if (parent && !drawn(parent)) return `${who(parent)} is hidden ${hidden}; keep them under it and show it if it belongs in this shot.`;
  if (!live.some(drawn)) return `they are hidden ${hidden}.`;
  const onArtboard = (id: string) =>
    frames.some((f) =>
      views(f).some((v) => {
        const b = nodeBounds(v, id);
        return !!b && overlaps(b, artboard(v));
      }),
    );
  if (live.some(onArtboard)) {
    const clipped = live.some((id) => [id, ...ancestors(doc, id)].some((a) => isClip(doc.nodes[a])));
    return clipped ? "their boxes reach the artboard, but the clip mask boxes they sit in leave nothing of them at every sample." : "no sample shows them inside the artboard where they draw.";
  }
  const at0 = live.length === 1 && nodeBounds(frames[0]!, live[0]!);
  const where = `they lie outside the ${doc.width}x${doc.height} artboard at every sample${at0 ? ` (t=0: world ${span(at0)})` : ""}`;
  if (!parent) return `${where}; place them inside x 0..${doc.width}, y 0..${doc.height}.`;
  if (!onArtboard(parent)) {
    const pb = nodeBounds(frames[0]!, parent);
    return `${where}, and so does ${who(parent)}${pb ? ` (t=0: world ${span(pb)})` : ""}. If ${who(parent)} belongs in this shot, keep them under it and fix its placement.`;
  }
  const local = localArtboard(frames[0]!, parent);
  return `${where}. Keep them under ${who(parent)} and fix their local coordinates${local ? `: at t=0 the artboard spans ${span(local)} in its local coordinates` : ""}.`;
}

export function gapLines(g: InkGap, doc: AnimaDocument, refs: ReadonlyMap<string, string>): string {
  const who = (id: string) => `${id} ${JSON.stringify(doc.nodes[id]?.name ?? "")}${refs.has(id) ? ` (your ref "${refs.get(id)}")` : ""}`;
  const fresh = new Set(g.added);
  const roots = g.added.filter((id) => !fresh.has(doc.nodes[id]?.parent ?? ""));
  const byParent = new Map<string | null, string[]>();
  roots.forEach((id) => byParent.set(doc.nodes[id]?.parent ?? null, [...(byParent.get(doc.nodes[id]?.parent ?? null) ?? []), id]));
  const frames = sampleFrames(doc);
  const sampling = frames.length > 1 ? "at t=0 and the active clip's quarter points" : "at t=0";
  const head =
    g.kind === "empty"
      ? `- nothing the plan added can draw: no node it added has a visible fill or stroke on drawable geometry ${sampling}.`
      : `- nothing the plan added shows in the frame: judged by bounding boxes ${sampling}, no node it added draws inside the ${doc.width}x${doc.height} artboard.`;
  const lines = [...byParent].map(([parent, ids]) => {
    const listed = ids.slice(0, MAX_LISTED).map(who).join(", ") + (ids.length > MAX_LISTED ? ` and ${ids.length - MAX_LISTED} more` : "");
    return `  - ${listed} ${parent ? `under ${who(parent)}` : "at the root"}: ${reason(doc, frames, parent, ids, who)}`;
  });
  return [head, ...lines].join("\n");
}
