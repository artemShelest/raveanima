import {
  checkPaintRoles,
  docStyle,
  drawnNodes,
  evaluateFrame,
  INK_MODES,
  inkPalette,
  nodeBounds,
  nodePaints,
  paintColors,
  paintIssueKey,
  paintSampleTimes,
  paintShows,
  roleSwatches,
  swatchClassifier,
  type AnimaDocument,
  type AnimaNode,
  type Color,
  type InkMode,
  type InkPalette,
  type InkStyle,
  type PaintIssue,
} from "@raveanima/core";
import { sceneSampleTimes } from "./checks.js";
import type { AppliedStep } from "./plan.js";

export interface InkCheck {
  mode: InkMode;
  palette: InkPalette;
  accent: Color;
}

// A tone repaints every colour as drawn, so each new node would fail and the model cannot fix that by painting.
export function inkCheck(doc: AnimaDocument, style: InkStyle | undefined, accent?: Color): InkCheck | undefined {
  if (!style || style === "auto") return undefined;
  const palette = inkPalette(accent);
  const { tone } = docStyle(doc);
  if (tone !== "color") throw new Error(`ink style ${style}: the document's style.set tone is ${tone}, which repaints every colour; run style.set {"tone":"color"} or use the auto style`);
  return { mode: style, palette, accent: palette.accent[0]! };
}

export function styleContract(mode: InkMode, palette: InkPalette): string {
  const m = INK_MODES[mode];
  const ink = palette.ink[0];
  const colours = [`ink ${ink}`, ...(m.neutral ? [`neutral greys ${palette.neutral.join(" and ")}`] : []), ...(m.accent ? [`accents ${palette.accent.join(" and ")}`] : [])].join(", ");
  const greys = palette.neutral.join("/");
  const accents = palette.accent.join("/");
  const fills =
    m.neutral && m.accent ? `Fills: flat greys ${greys} for shading and the accents ${accents} on a few selected regions.`
    : m.neutral ? `Fills: flat greys ${greys} for shading.`
    : m.accent ? `Fills: only the accents ${accents}, on a few selected regions.`
    : "Fills: none.";
  return (
    `Paint contract (mandatory): the only colours allowed anywhere (fills, strokes, keyframed colours) are ${colours}. ` +
    `Every stroke and text uses ink ${ink}; ink is never a fill. ${fills} Every other new shape and every new open path sets "fill": null. ` +
    "No other colours, no white fills, no gradients, no opacity below 1, no blur or shadow. Set the paints on the nodes themselves, not with style.set. " +
    "Build editable vector nodes (groups, shapes, paths). Do not repaint existing nodes the request does not mention."
  );
}

// Issues the document already had are the user's artwork, never the plan's fault. Both documents are sampled at the
// same times, so keys the plan adds cannot turn an untouched colour animation's in-betweens into new issues.
export function newPaintIssues(ink: InkCheck, before: AnimaDocument, after: AnimaDocument): PaintIssue[] {
  const times = [...paintSampleTimes(before).times, ...paintSampleTimes(after).times];
  const check = (doc: AnimaDocument) => checkPaintRoles(doc, ink.mode, { accent: ink.accent, times }).issues;
  const found = check(after);
  if (!found.length) return [];
  const old = new Set(check(before).map(paintIssueKey));
  return found.filter((i) => !old.has(paintIssueKey(i)));
}

function allowedText(i: PaintIssue, ink: InkCheck): string {
  const swatches = roleSwatches(ink.mode, i.role, ink.palette);
  if (i.role === "background") return `the artboard must draw as paper ${swatches.join("")}`;
  if (i.role === "effect") return "no blur or shadow is allowed";
  if (i.role === "opacity") return "opacity must be 1";
  if (i.role === "image") return "images are not allowed";
  const opaque = i.kind === "gradient" ? "one flat colour, " : i.kind === "alpha" ? "opaque, " : "";
  if (!swatches.length) return `a ${i.role} must be none ("${i.role}": null)`;
  const options = i.role === "text" ? swatches : [...swatches, "none"];
  return `a ${i.role} must be ${opaque}${options.length > 1 ? `${options.slice(0, -1).join(", ")} or ${options.at(-1)}` : options[0]}`;
}

export interface InkGap {
  kind: "empty" | "unseen" | "noInk";
  /** The nodes the plan added. */
  added: string[];
}

function inFrame(frame: AnimaDocument, id: string): boolean {
  const b = nodeBounds(frame, id);
  return !!b && b.x <= frame.width && b.y <= frame.height && b.x + b.width >= 0 && b.y + b.height >= 0;
}

/** Shapes, text and images drawing a visible paint inside the artboard at any scene sample time. */
function shownNodes(doc: AnimaDocument): AnimaNode[] {
  return sceneSampleTimes(doc).flatMap((t) => {
    const frame = evaluateFrame(doc, t);
    return drawnNodes(frame)
      .map((d) => d.node)
      .filter((n) => n.type !== "group" && (n.type === "image" || nodePaints(n).some((p) => paintShows(p.paint))) && inFrame(frame, n.id));
  });
}

// Fires only when the plan added nodes, so an edit that deletes or moves things is never a gap. The ink-stroke rule
// applies to a plan drawing into a blank frame: later fill-only details (a shade patch) are legitimate.
export function inkGaps(ink: InkCheck, before: AnimaDocument, after: AnimaDocument): InkGap[] {
  const added = Object.keys(after.nodes).filter((id) => !before.nodes[id]);
  if (!added.length) return [];
  const fresh = new Set(added);
  const isAdded = (id: string | null): boolean => !!id && (fresh.has(id) || isAdded(after.nodes[id]?.parent ?? null));
  const shown = shownNodes(after);
  if (!shown.some((n) => isAdded(n.id))) return [{ kind: shown.length ? "unseen" : "empty", added }];
  if (shownNodes(before).length) return [];
  const isInk = swatchClassifier(ink.palette);
  const inked = shown.some((n) => nodePaints(n).some((p) => p.role === "stroke" && paintShows(p.paint) && paintColors(p.paint).some((c) => isInk(c) === "ink")));
  return inked ? [] : [{ kind: "noInk", added }];
}

const MAX_LISTED = 6;

function gapLine(g: InkGap, ink: InkCheck, doc: AnimaDocument, refs: Map<string, string>): string {
  if (g.kind === "noInk") return `- no ink stroke: nothing the plan drew has a visible ink ${ink.palette.ink[0]} stroke; outline the subject with ink strokes`;
  const who = g.added.slice(0, MAX_LISTED).map((id) => `${id} ${JSON.stringify(doc.nodes[id]?.name ?? "")}${refs.has(id) ? ` (your ref "${refs.get(id)}")` : ""}`);
  const more = g.added.length > MAX_LISTED ? ` and ${g.added.length - MAX_LISTED} more` : "";
  const what = g.kind === "empty" ? "the scene has no visible drawing in the frame" : "nothing the plan added is visible in the frame";
  return (
    `- ${what}: the plan added ${who.join(", ")}${more}, but none draws a visible fill or stroke inside the ${doc.width}x${doc.height} artboard at t=0 or along the clip. ` +
    "An empty group draws nothing; draw the shapes and paths inside the artboard, with ink strokes"
  );
}

const NAMES_THE_ROLE = new Set<PaintIssue["role"]>(["fill", "stroke", "text", "background"]);

export function inkIssuesMessage(issues: PaintIssue[], gaps: InkGap[], ink: InkCheck, applied: AppliedStep[], doc: AnimaDocument): string {
  const refs = new Map(applied.flatMap((s) => (s.id && s.ref ? [[s.id, s.ref] as const] : [])));
  const line = (i: PaintIssue) => {
    const who = i.nodeId ? `${i.nodeId} ${JSON.stringify(i.name)}${refs.has(i.nodeId) ? ` (your ref "${refs.get(i.nodeId)}")` : ""}` : "artboard";
    const at = i.at === "t=0" ? "" : ` at ${i.at}`;
    return `- ${who}: ${NAMES_THE_ROLE.has(i.role) ? `${i.role} ` : ""}${i.paint}${at}; ${allowedText(i, ink)}`;
  };
  const toned = issues.some((i) => i.at.includes("rendered in tone")) ? "\nA style.set tone repaints every colour; do not set one." : "";
  const fix = [...(gaps.length ? ["draw what is missing"] : []), ...(issues.length ? ["fix these paints in the steps that set them"] : [])].join(", ");
  const lines = [...gaps.map((g) => gapLine(g, ink, doc, refs)), ...issues.map(line)];
  return `The plan ran, but it breaks the ${ink.mode} ${issues.length ? "paint contract" : "style"}:\n${lines.join("\n")}${toned}\n${fix[0]!.toUpperCase()}${fix.slice(1)} and keep everything else.`;
}
