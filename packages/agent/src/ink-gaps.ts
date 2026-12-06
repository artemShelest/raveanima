import { apply, cameraGroup, drawnNodes, evaluateFrame, invert, nodeBounds, nodePaints, paintShows, walkNodes, worldMatrix, type AnimaDocument, type AnimaNode, type Bounds } from "@raveanima/core";
import { sceneSampleTimes, withoutCamera } from "./checks.js";

export interface InkGap {
  kind: "empty" | "unseen";
  /** The nodes the plan added. */
  added: string[];
}

const artboard = (doc: AnimaDocument): Bounds => ({ x: 0, y: 0, width: doc.width, height: doc.height });
// nodeBounds measures the contour; a centred stroke paints half its width beyond it (miter spikes ignored).
function paintedBounds(frame: AnimaDocument, n: AnimaNode, b: Bounds): Bounds {
  if (!n.stroke || n.stroke.width <= 0 || !paintShows(n.stroke.paint)) return b;
  const m = worldMatrix(frame, n.id);
  const pad = (n.stroke.width / 2) * Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));
  return { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
}
const overlaps = (a: Bounds, b: Bounds) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
const onArtboard = (doc: AnimaDocument, id: string) => {
  const b = nodeBounds(doc, id);
  return !!b && overlaps(b, artboard(doc));
};
// trimContours draws nothing for a window this narrow.
const trimmedAway = (n: AnimaNode) => "trimStart" in n && Math.abs(n.trimEnd - n.trimStart) <= 1e-9;
const blankText = (n: AnimaNode) => n.type === "text" && !n.text.trim();
const paints = (n: AnimaNode) => n.type === "image" || (!blankText(n) && nodePaints(n).some((p) => paintShows(p.paint)));

// A singular world transform (a zero scale here or on an ancestor) draws nothing.
const collapsed = (frame: AnimaDocument, id: string) => {
  const m = worldMatrix(frame, id);
  return Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12;
};

function ancestors(doc: AnimaDocument, id: string): string[] {
  const parent = doc.nodes[id]?.parent;
  return parent ? [parent, ...ancestors(doc, parent)] : [];
}

function intersect(a: Bounds, b: Bounds): Bounds | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width >= 0 && height >= 0 ? { x, y, width, height } : null;
}

/** The node's box cut by the artboard and every ancestor clip mask's box; null when nothing is left. */
function visibleBox(frame: AnimaDocument, id: string, b: Bounds): Bounds | null {
  return ancestors(frame, id).reduce<Bounds | null>((box, a) => {
    const g = frame.nodes[a]!;
    if (!box || g.type !== "group" || !g.clip || g.children.length < 2) return box;
    const mask = frame.nodes[g.children[0]!];
    if (!mask || mask.type === "group") return box;
    const m = nodeBounds(frame, mask.id);
    return m && intersect(box, m);
  }, intersect(b, artboard(frame)));
}

/** Leaves drawing a visible paint whose box, cut by the artboard and every ancestor clip mask's box, is not empty at some sample time. */
function shownIds(doc: AnimaDocument): Set<string> {
  const shown = new Set<string>();
  for (const t of sceneSampleTimes(doc)) {
    const frame = evaluateFrame(doc, t);
    for (const { node: n } of drawnNodes(frame)) {
      if (n.type === "group" || trimmedAway(n) || !paints(n) || collapsed(frame, n.id)) continue;
      const contour = nodeBounds(frame, n.id);
      const b = contour && paintedBounds(frame, n, contour);
      if (b && visibleBox(frame, n.id, b)) shown.add(n.id);
    }
  }
  return shown;
}

// Only a plan that adds nodes can have a gap, so an edit that moves or deletes things never does.
export function inkGaps(before: AnimaDocument, after: AnimaDocument): InkGap[] {
  const added = Object.keys(after.nodes).filter((id) => !before.nodes[id]);
  if (!added.length) return [];
  const fresh = new Set(added);
  const shown = shownIds(after);
  if ([...shown].some((id) => [id, ...ancestors(after, id)].some((a) => fresh.has(a)))) return [];
  return [{ kind: shown.size ? "unseen" : "empty", added }];
}

const MAX_LISTED = 6;
const r = Math.round;
const span = (b: Bounds) => `x ${r(b.x)}..${r(b.x + b.width)}, y ${r(b.y)}..${r(b.y + b.height)}`;

function drawsAnything(doc: AnimaDocument, id: string): boolean {
  const n = doc.nodes[id];
  if (!n) return false;
  return n.type === "group" ? n.children.some((c) => drawsAnything(doc, c)) : paints(n);
}

function reason(doc: AnimaDocument, parent: string | null, roots: string[], who: (id: string) => string): string {
  const shown = shownIds(doc);
  const frames = sceneSampleTimes(doc).map((t) => evaluateFrame(doc, t));
  const empty = roots.filter((id) => !drawsAnything(doc, id));
  if (empty.length === roots.length) {
    const groups = empty.some((id) => doc.nodes[id]!.type === "group") ? " An empty group draws nothing; add its shapes and paths inside it." : "";
    return `they set no visible fill or stroke.${groups}`;
  }
  const onFrame = (id: string) => frames.some((f) => onArtboard(f, id));
  const at0 = (id: string) => {
    const b = nodeBounds(frames[0]!, id);
    return b ? ` (t=0: world ${span(b)})` : "";
  };
  const elsewhere = `Add them under a parent that is on the artboard (${suggestParent(doc, shown, parent)})`;
  if (parent === null) return `they lie outside the artboard at every sample${roots.length === 1 ? at0(roots[0]!) : ""}; move them into frame.`;
  if (!frames.some((f) => drawnNodes(f).some((d) => d.node.id === parent))) return `${who(parent)} is hidden (visible false or opacity 0) at every sample. ${elsewhere} or show ${who(parent)}.`;
  if (!onFrame(parent)) {
    const camera = cameraGroup(doc)?.id;
    const carried = camera && [parent, ...ancestors(doc, parent)].includes(camera) && frames.some((f) => onArtboard(withoutCamera(f, camera), parent));
    const why = carried ? `is carried off-frame by the camera group ${who(camera)} at every sample` : "lies outside the artboard at every sample";
    return `${who(parent)} ${why}${at0(parent)}. ${elsewhere} or move ${who(parent)} into frame.`;
  }
  if (roots.some(onFrame)) return `they are clipped away or trimmed to nothing at every sample.`;
  const local = invert(worldMatrix(frames[0]!, parent));
  const [a, b] = [apply(local, 0, 0), apply(local, doc.width, doc.height)];
  const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
  return `${who(parent)} is on the artboard, but they lie outside it at every sample${roots.length === 1 ? at0(roots[0]!) : ""}. At t=0 the artboard spans ${span(box)} in ${who(parent)}'s local coordinates; place them inside that.`;
}

function suggestParent(doc: AnimaDocument, shown: Set<string>, avoid: string | null): string {
  const around = new Set(avoid ? [avoid, ...ancestors(doc, avoid)] : []);
  let pick: string | undefined;
  walkNodes(doc, (n) => {
    if (pick || n.type !== "group" || around.has(n.id)) return;
    if ([...shown].some((id) => ancestors(doc, id).includes(n.id))) pick = n.id;
  });
  return pick ? `e.g. ${pick} ${JSON.stringify(doc.nodes[pick]!.name)}` : "or at the root";
}

export function gapLines(g: InkGap, doc: AnimaDocument, refs: ReadonlyMap<string, string>): string {
  const who = (id: string) => `${id} ${JSON.stringify(doc.nodes[id]?.name ?? "")}${refs.has(id) ? ` (your ref "${refs.get(id)}")` : ""}`;
  const fresh = new Set(g.added);
  const roots = g.added.filter((id) => !fresh.has(doc.nodes[id]?.parent ?? ""));
  const byParent = new Map<string | null, string[]>();
  roots.forEach((id) => byParent.set(doc.nodes[id]?.parent ?? null, [...(byParent.get(doc.nodes[id]?.parent ?? null) ?? []), id]));
  const sampling = sceneSampleTimes(doc).length > 1 ? "at t=0 and the active clip's quarter points" : "at t=0";
  const what = g.kind === "empty" ? "the scene has no visible drawing in the frame" : "nothing the plan added is visible in the frame";
  const head = `- ${what}: no node the plan added draws a visible fill or stroke inside the ${doc.width}x${doc.height} artboard ${sampling}.`;
  const lines = [...byParent].map(([parent, ids]) => {
    const listed = ids.slice(0, MAX_LISTED).map(who).join(", ") + (ids.length > MAX_LISTED ? ` and ${ids.length - MAX_LISTED} more` : "");
    return `  - ${listed} ${parent ? `under ${who(parent)}` : "at the root"}: ${reason(doc, parent, ids, who)}`;
  });
  return [head, ...lines].join("\n");
}
