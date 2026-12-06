import { docStyle, formatColor, isColor, parseColor, type AnimaDocument, type AnimaNode, type Color, type Paint } from "@raveanima/core";

export const MODES = {
  strokes: { neutral: false, accent: false },
  "strokes-accent": { neutral: false, accent: true },
  "strokes-shades": { neutral: true, accent: false },
  "strokes-shades-accent": { neutral: true, accent: true },
} as const;
export type Mode = keyof typeof MODES;
export type Rule = "exact" | "tolerant";
export type PaintClass = "ink" | "neutral" | "accent" | "paper" | "other";

export const SWATCHES = { ink: ["#202020"], neutral: ["#b0b0b0", "#707070"], accent: ["#c44b35", "#913629"], paper: ["#ffffff"] } as const;
const DEFAULT_FILL = "#ff3b2e";

// Tolerant rule in OKLCH (L 0..1, C chroma, h degrees). Values: experiments/ink-style/RESULTS.md#checker.
const GREY_MAX_C = 0.03;
const INK_MAX_L = 0.35;
const INK_MAX_C = 0.04;
const PAPER_MIN_L = 0.97;
const ACCENT_HUE = 31.5;
const ACCENT_HUE_TOL = 15;
const ACCENT_C = [0.04, 0.19] as const;
const ACCENT_L = [0.3, 0.85] as const;

const srgbToLinear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);

export function oklch(c: Color): { l: number; c: number; h: number } {
  const p = parseColor(c);
  const [r, g, b] = [p.r, p.g, p.b].map(srgbToLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

const rgbHex = (c: Color) => formatColor({ ...parseColor(c), a: 1 }).toLowerCase();
const within = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi;
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** Alpha is ignored here; callers flag it separately. */
export function classify(color: Color, rule: Rule): PaintClass {
  if (rule === "exact") {
    const hex = rgbHex(color);
    const hit = (Object.keys(SWATCHES) as (keyof typeof SWATCHES)[]).find((k) => (SWATCHES[k] as readonly string[]).includes(hex));
    return hit ?? "other";
  }
  const { l, c, h } = oklch(color);
  if (l <= INK_MAX_L && c <= INK_MAX_C) return "ink";
  if (c <= GREY_MAX_C) return l >= PAPER_MIN_L ? "paper" : "neutral";
  if (hueGap(h, ACCENT_HUE) <= ACCENT_HUE_TOL && within(c, ACCENT_C) && within(l, ACCENT_L)) return "accent";
  return "other";
}

export function allowed(mode: Mode): Set<PaintClass> {
  const m = MODES[mode];
  return new Set<PaintClass>(["ink", ...(m.neutral ? (["neutral"] as const) : []), ...(m.accent ? (["accent"] as const) : [])]);
}

export type IssueKind =
  | "offPalette"
  | "paperFill"
  | "defaultFill"
  | "gradient"
  | "effect"
  | "alpha"
  | "raster"
  | "fillOnOpenPath"
  | "missingStroke"
  | "noInk"
  | "noShading"
  | "noAccent"
  | "toneConflict";
const PALETTE_KINDS: ReadonlySet<IssueKind> = new Set(["offPalette", "paperFill", "defaultFill", "gradient", "effect", "alpha", "raster"]);

export interface Issue {
  kind: IssueKind;
  node?: string;
  detail: string;
}

export interface PaintUse {
  node: string;
  where: string;
  color: Color;
  cls: PaintClass;
}

export interface DocCheck {
  palettePass: boolean;
  structurePass: boolean;
  pass: boolean;
  tone: string;
  issues: Issue[];
  paints: PaintUse[];
  counts: { shapes: number; unfilled: number; inkFills: number; neutralFills: number; accentPaints: number };
}

const SHAPES = new Set(["rect", "ellipse", "polygon", "star", "path"]);
const colorsOf = (p: Paint): Color[] => (p.type === "none" ? [] : p.type === "solid" ? [p.color] : p.stops.map((s) => s.color));
const visiblePaint = (p: Paint) => colorsOf(p).some((c) => isColor(c) && parseColor(c).a > 0);
const isOpenPath = (n: AnimaNode) => n.type === "path" && !n.closed && !n.subpaths.some((s) => s.closed);

function clipMasks(doc: AnimaDocument): Set<string> {
  return new Set(Object.values(doc.nodes).flatMap((n) => (n.type === "group" && n.clip && n.children.length > 1 ? [n.children[0]!] : [])));
}

function nodePaints(n: AnimaNode): { where: string; paint: Paint }[] {
  if (n.type === "group" || n.type === "image") return [];
  return [{ where: "fill", paint: n.fill }, ...(n.stroke && n.stroke.width > 0 ? [{ where: "stroke", paint: n.stroke.paint }] : [])];
}

function keyedColors(doc: AnimaDocument): { node: string; where: string; color: Color }[] {
  return doc.animations.flatMap((a) =>
    a.tracks.filter((t) => t.prop.endsWith("color")).flatMap((t) => t.keys.filter((k) => isColor(k.value)).map((k) => ({ node: t.nodeId, where: `${a.id}:${t.prop}@${k.time}`, color: k.value as Color }))),
  );
}

function keyedEffects(doc: AnimaDocument): Issue[] {
  return doc.animations.flatMap((a) =>
    a.tracks.flatMap((t): Issue[] => {
      const vals = t.keys.map((k) => k.value).filter((v): v is number => typeof v === "number");
      if (t.prop === "opacity" && vals.some((v) => v < 1)) return [{ kind: "alpha", node: t.nodeId, detail: `${a.id}:opacity keyed below 1` }];
      if ((t.prop === "blur" || t.prop === "shadow.blur") && vals.some((v) => v > 0)) return [{ kind: "effect", node: t.nodeId, detail: `${a.id}:${t.prop} keyed` }];
      return [];
    }),
  );
}

function paintIssues(u: PaintUse, ok: Set<PaintClass>): Issue[] {
  const issues: Issue[] = [];
  if (parseColor(u.color).a < 1) issues.push({ kind: "alpha", node: u.node, detail: `${u.where} ${u.color}` });
  if (u.where === "fill" && rgbHex(u.color) === DEFAULT_FILL) issues.push({ kind: "defaultFill", node: u.node, detail: u.color });
  else if (u.cls === "paper" && u.where.includes("fill")) issues.push({ kind: "paperFill", node: u.node, detail: `${u.where} ${u.color}` });
  else if (!ok.has(u.cls)) issues.push({ kind: "offPalette", node: u.node, detail: `${u.where} ${u.color} (${u.cls})` });
  return issues;
}

export function checkDocument(doc: AnimaDocument, mode: Mode, rule: Rule): DocCheck {
  const ok = allowed(mode);
  const masks = clipMasks(doc);
  const nodes = Object.values(doc.nodes).filter((n) => !masks.has(n.id));
  const issues: Issue[] = [];
  const paints: PaintUse[] = [];
  const counts = { shapes: 0, unfilled: 0, inkFills: 0, neutralFills: 0, accentPaints: 0 };
  let inkStrokes = 0;
  for (const n of nodes) {
    if (n.type === "image") issues.push({ kind: "raster", node: n.id, detail: "image node" });
    if (n.blur > 0 || n.shadow) issues.push({ kind: "effect", node: n.id, detail: n.blur > 0 ? `blur ${n.blur}` : "shadow" });
    if (n.shadow && isColor(n.shadow.color)) paints.push({ node: n.id, where: "shadow", color: n.shadow.color, cls: classify(n.shadow.color, rule) });
    if (n.opacity < 1) issues.push({ kind: "alpha", node: n.id, detail: `opacity ${n.opacity}` });
    for (const { where, paint } of nodePaints(n)) {
      if (paint.type === "linear" || paint.type === "radial") issues.push({ kind: "gradient", node: n.id, detail: `${where} ${paint.type}` });
      for (const color of colorsOf(paint).filter(isColor)) paints.push({ node: n.id, where, color, cls: classify(color, rule) });
    }
    if (!SHAPES.has(n.type)) continue;
    counts.shapes++;
    const filled = visiblePaint(n.fill);
    const stroked = !!n.stroke && n.stroke.width > 0 && visiblePaint(n.stroke.paint);
    if (filled && isOpenPath(n)) issues.push({ kind: "fillOnOpenPath", node: n.id, detail: n.name });
    if (!filled && !isOpenPath(n)) counts.unfilled++;
    if (!filled && !stroked) issues.push({ kind: "missingStroke", node: n.id, detail: `${n.name} has neither fill nor stroke` });
  }
  for (const k of keyedColors(doc)) paints.push({ ...k, cls: classify(k.color, rule) });
  issues.push(...keyedEffects(doc));
  for (const u of paints) {
    issues.push(...paintIssues(u, ok));
    const isFill = u.where === "fill" || u.where.endsWith("fill.color");
    if (u.where === "stroke" && u.cls === "ink") inkStrokes++;
    if (isFill && u.cls === "ink") counts.inkFills++;
    if (isFill && u.cls === "neutral") counts.neutralFills++;
    if (u.cls === "accent") counts.accentPaints++;
  }
  if (!inkStrokes) issues.push({ kind: "noInk", detail: "no ink stroke" });
  if (MODES[mode].neutral && !counts.neutralFills) issues.push({ kind: "noShading", detail: "no neutral fill" });
  if (MODES[mode].accent && !counts.accentPaints) issues.push({ kind: "noAccent", detail: "no accent paint" });
  const tone = docStyle(doc).tone;
  if ((MODES[mode].accent && tone !== "color") || (MODES[mode].neutral && tone === "ink")) issues.push({ kind: "toneConflict", detail: `tone ${tone} draws the requested ${MODES[mode].accent ? "accent" : "shading"} away` });
  const palettePass = !issues.some((i) => PALETTE_KINDS.has(i.kind));
  const structurePass = !issues.some((i) => !PALETTE_KINDS.has(i.kind));
  return { palettePass, structurePass, pass: palettePass && structurePass, tone, issues, paints, counts };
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

/** Cross-check of the export at one time, as drawn in the document's tone; the artboard rect is skipped. */
export function checkSvg(svg: string, mode: Mode, rule: Rule): SvgCheck {
  const ok = allowed(mode);
  const body = svg.replace(/<rect width="100%" height="100%" fill="[^"]*"\/>/, "");
  const found = [...body.matchAll(/(?:fill|stroke|stop-color|flood-color)="(rgba?\([^"]+\))"/g)].map((m) => SVG_RGB.exec(m[1]!)!);
  const unique = [...new Set(found.map(([, r, g, b, a]) => formatColor({ r: +r!, g: +g!, b: +b!, a: a === undefined ? 1 : +a })))];
  const colors = unique.map((color) => ({ color, cls: classify(color, rule) }));
  const flags = [
    ...(/<(linear|radial)Gradient/.test(body) ? ["gradient"] : []),
    ...(/<filter id="[^"]*-fx"/.test(body) ? ["effect"] : []),
    ...(/<image /.test(body) ? ["raster"] : []),
    ...(/opacity="0?\.\d+"/.test(body) || unique.some((c) => parseColor(c).a < 1) ? ["alpha"] : []),
  ];
  return { pass: !flags.length && colors.every((c) => ok.has(c.cls)), colors, flags };
}
