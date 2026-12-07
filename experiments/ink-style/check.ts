import {
  checkPaintRoles,
  docStyle,
  drawnNodes,
  evaluateFrame,
  fillClasses,
  formatColor,
  INK_MODES,
  inkPalette,
  isClosedShape,
  isColor,
  nodePaints,
  paintSampleTimes,
  paintShows,
  parseColor,
  swatchClassifier,
  toOklch,
  type AnimaDocument,
  type AnimaNode,
  type Color,
  type InkMode,
  type PaintClass,
  type PaintIssue,
  type PaintUse,
} from "@raveanima/core";

export const MODES = INK_MODES;
export type Mode = InkMode;
export type Rule = "exact" | "tolerant";
export type { PaintClass };

export const SWATCHES = inkPalette();

export const SUBJECTS = {
  robot: { prompt: "A small friendly robot head with a visor and antenna; move it right and back.", select: /robot|head/i },
  walker: { prompt: "A person walking past a tree, with an arm overlapping the torso and a branch behind the person; animate the arm/leg motion.", select: /person|walker|man|woman|figure|character/i },
  street: { prompt: "A rainy street with a foreground bicycle, distant buildings and a single shop sign; move the camera horizontally (simulate by moving scene groups if needed).", select: /bicycle|bike/i },
} as const;

// Tolerant rule in OKLCH (L 0..1, C chroma, h degrees); ACCENT_HUE is the mean hue of the two accent swatches.
const GREY_MAX_C = 0.03;
const INK_MAX_L = 0.35;
const INK_MAX_C = 0.04;
const PAPER_MIN_L = 0.97;
const ACCENT_HUE = 31.5;
const ACCENT_HUE_TOL = 15;
const ACCENT_C = [0.04, 0.19] as const;
const ACCENT_L = [0.3, 0.85] as const;

const within = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi;
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const exact = swatchClassifier(SWATCHES);

/** Alpha is ignored here; callers flag it separately. A string that is not a hex colour is "other". */
export function classify(color: string, rule: Rule): PaintClass {
  if (!isColor(color)) return "other";
  if (rule === "exact") return exact(color);
  const { l, c, h } = toOklch(color);
  if (l <= INK_MAX_L && c <= INK_MAX_C) return "ink";
  if (c <= GREY_MAX_C) return l >= PAPER_MIN_L ? "paper" : "neutral";
  if (hueGap(h, ACCENT_HUE) <= ACCENT_HUE_TOL && within(c, ACCENT_C) && within(l, ACCENT_L)) return "accent";
  return "other";
}

export function allowed(mode: Mode): Set<PaintClass> {
  return new Set<PaintClass>(["ink", ...fillClasses(mode)]);
}

export type IssueKind = PaintIssue["kind"] | "missingStroke" | "noInk" | "noShading" | "noAccent" | "toneConflict" | "checkError";
const STRUCTURE_KINDS: ReadonlySet<IssueKind> = new Set(["missingStroke", "noInk", "noShading", "noAccent", "toneConflict", "checkError"]);

export interface Issue {
  kind: IssueKind;
  node?: string;
  detail: string;
}

export interface DocCheck {
  palettePass: boolean;
  structurePass: boolean;
  pass: boolean;
  tone: string;
  frames: number;
  issues: Issue[];
  /** Not failures: a fill on an open path (drawn by no renderer or export), a strided frame grid. */
  notes: string[];
  paints: { node: string; role: PaintUse["role"]; color: string; cls: PaintClass }[];
  counts: { shapes: number; unfilled: number; neutralFills: number; accentFills: number };
}

const SHAPES = new Set(["rect", "ellipse", "polygon", "star", "path"]);
const isPaper = (c: string, rule: Rule) => classify(c, rule) === "paper" && parseColor(c).a >= 1;
const isShape = (n: AnimaNode) => SHAPES.has(n.type);

/**
 * The product's paint-role check (`checkPaintRoles`) under the exact or tolerant rule, plus the experiment's
 * structure checks over the same sampled frames: shapes that draw nothing, no ink, no shading or accent where
 * requested, a tone that draws them away.
 */
export function checkDocument(doc: AnimaDocument, mode: Mode, rule: Rule): DocCheck {
  const tone = docStyle(doc).tone;
  const roles = checkPaintRoles(doc, mode, { classify: (c) => classify(c, rule) });
  const issues: Issue[] = roles.issues.map((i) => ({ kind: i.kind, ...(i.nodeId ? { node: i.nodeId } : {}), detail: `${i.role} ${i.paint}${i.cls ? ` (${i.cls})` : ""} (${i.at})` }));
  const missing = new Set<string>();
  const counts = { shapes: 0, unfilled: 0, neutralFills: 0, accentFills: 0 };
  paintSampleTimes(doc).times.forEach(({ anim, t }, n) => {
    const drawn = drawnNodes(evaluateFrame(doc, t, anim)).map((d) => d.node).filter(isShape);
    drawn.filter((node) => !nodePaints(node).some((p) => paintShows(p.paint))).forEach((node) => missing.add(node.id));
    if (n > 0) return;
    counts.shapes = drawn.length;
    counts.unfilled = drawn.filter((node) => isClosedShape(node) && !paintShows(node.fill)).length;
  });
  const fills = (cls: PaintClass) => new Set(roles.uses.filter((u) => u.role === "fill" && u.cls === cls).map((u) => u.nodeId)).size;
  counts.neutralFills = fills("neutral");
  counts.accentFills = fills("accent");
  const m = MODES[mode];
  for (const id of missing) issues.push({ kind: "missingStroke", node: id, detail: `${doc.nodes[id]?.name ?? id} draws neither fill nor stroke` });
  if (!roles.uses.some((u) => u.role === "stroke" && u.cls === "ink")) issues.push({ kind: "noInk", detail: "no ink stroke" });
  if (m.neutral && !counts.neutralFills) issues.push({ kind: "noShading", detail: "no neutral fill" });
  if (m.accent && !counts.accentFills) issues.push({ kind: "noAccent", detail: "no accent fill" });
  if ((m.accent && tone !== "color") || (m.neutral && tone === "ink")) issues.push({ kind: "toneConflict", detail: `tone ${tone} draws the requested ${m.accent ? "accent" : "shading"} away` });
  const palettePass = !issues.some((i) => !STRUCTURE_KINDS.has(i.kind));
  const structurePass = !issues.some((i) => STRUCTURE_KINDS.has(i.kind));
  const paints = roles.uses.map((u) => ({ node: u.nodeId, role: u.role, color: u.color, cls: u.cls }));
  return { palettePass, structurePass, pass: palettePass && structurePass, tone, frames: roles.frames, issues, notes: roles.notes, paints, counts };
}

export interface IdentityCheck {
  pass: boolean;
  removed: string[];
  retyped: string[];
  reparented: string[];
  /** Moved into a new group under its old parent: ids and ancestry kept. */
  wrapped: string[];
  repainted: string[];
  added: number;
}

export function identity(before: AnimaDocument, after: AnimaDocument): IdentityCheck {
  const kept = Object.values(before.nodes).filter((n) => after.nodes[n.id]);
  const removed = Object.keys(before.nodes).filter((id) => !after.nodes[id]);
  const retyped = kept.filter((n) => after.nodes[n.id]!.type !== n.type).map((n) => n.id);
  const moved = kept.filter((n) => after.nodes[n.id]!.parent !== n.parent);
  const isWrap = (n: AnimaNode) => {
    const p = after.nodes[n.id]!.parent;
    return !!p && !before.nodes[p] && after.nodes[p]!.parent === n.parent;
  };
  const wrapped = moved.filter(isWrap).map((n) => n.id);
  const reparented = moved.filter((n) => !isWrap(n)).map((n) => n.id);
  const paintKey = (n: AnimaNode) => JSON.stringify([n.fill, n.stroke?.paint ?? null]);
  const repainted = kept.filter((n) => paintKey(after.nodes[n.id]!) !== paintKey(n)).map((n) => n.id);
  const added = Object.keys(after.nodes).filter((id) => !before.nodes[id]).length;
  return { pass: !removed.length && !retyped.length && !reparented.length, removed, retyped, reparented, wrapped, repainted, added };
}

export interface SvgCheck {
  pass: boolean;
  colors: { color: Color; cls: PaintClass }[];
  flags: string[];
}

const SVG_RGB = /rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)/;

/** Cross-check of the export at one time, as drawn in the document's tone; the artboard rect must be paper. */
export function checkSvg(svg: string, mode: Mode, rule: Rule): SvgCheck {
  const ok = allowed(mode);
  const artboard = /<rect width="100%" height="100%" fill="(rgba?\([^"]+\))"\/>/.exec(svg);
  const toHex = ([, r, g, b, a]: RegExpExecArray) => formatColor({ r: +r!, g: +g!, b: +b!, a: a === undefined ? 1 : +a });
  const paper = !!artboard && isPaper(toHex(SVG_RGB.exec(artboard[1]!)!), rule);
  const body = artboard ? svg.replace(artboard[0], "") : svg;
  const found = [...body.matchAll(/(?:fill|stroke|stop-color|flood-color)="(rgba?\([^"]+\))"/g)].map((m) => SVG_RGB.exec(m[1]!)!);
  const unique = [...new Set(found.map(toHex))];
  const colors = unique.map((color) => ({ color, cls: classify(color, rule) }));
  const flags = [
    ...(paper ? [] : ["background"]),
    ...(/<(linear|radial)Gradient/.test(body) ? ["gradient"] : []),
    ...(/<filter id="[^"]*-fx"/.test(body) ? ["effect"] : []),
    ...(/<image /.test(body) ? ["raster"] : []),
    ...(/opacity="0?\.\d+"/.test(body) || unique.some((c) => parseColor(c).a < 1) ? ["alpha"] : []),
  ];
  return { pass: !flags.length && colors.every((c) => ok.has(c.cls)), colors, flags };
}

export const ATTEMPT_CAUSES = ["child under a shape", "parent or children in props", "unknown ref", "params", "scene check", "other"] as const;
export type AttemptCause = (typeof ATTEMPT_CAUSES)[number];

export function attemptCause(e: { stage: string; message: string }): AttemptCause {
  if (e.stage === "check") return "scene check";
  if (/only groups can hold children/.test(e.message)) return "child under a shape";
  if (/Unrecognized key: "(parent|children)"/.test(e.message)) return "parent or children in props";
  if (/unknown ref/.test(e.message)) return "unknown ref";
  if (/invalid params|does not apply/.test(e.message)) return "params";
  return "other";
}
