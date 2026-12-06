import { docStyle, evaluateFrame, formatColor, isColor, parseColor, toned, type AnimaDocument, type AnimaNode, type Color, type Paint } from "@raveanima/core";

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

// Tolerant rule in OKLCH (L 0..1, C chroma, h degrees); ACCENT_HUE is the mean hue of the two accent swatches.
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

/** Alpha is ignored here; callers flag it separately. A string that is not a hex colour is "other". */
export function classify(color: string, rule: Rule): PaintClass {
  if (!isColor(color)) return "other";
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
  return new Set<PaintClass>(["ink", ...fillClasses(mode)]);
}

/** Strokes and text glyphs are line work: ink only. Strokes-only allows no fill at all. */
export function fillClasses(mode: Mode): PaintClass[] {
  const m = MODES[mode];
  return [...(m.neutral ? (["neutral"] as const) : []), ...(m.accent ? (["accent"] as const) : [])];
}

export type IssueKind =
  | "offPalette"
  | "wrongRole"
  | "paperFill"
  | "defaultFill"
  | "gradient"
  | "effect"
  | "alpha"
  | "raster"
  | "missingStroke"
  | "noInk"
  | "noShading"
  | "noAccent"
  | "toneConflict"
  | "checkError"
  | "background";
const PALETTE_KINDS: ReadonlySet<IssueKind> = new Set(["offPalette", "wrongRole", "paperFill", "defaultFill", "gradient", "effect", "alpha", "raster", "background"]);

export interface Issue {
  kind: IssueKind;
  node?: string;
  detail: string;
}

type Role = "fill" | "stroke" | "text" | "shadow";

export interface PaintUse {
  node: string;
  role: Role;
  color: string;
  cls: PaintClass;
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
  paints: PaintUse[];
  counts: { shapes: number; unfilled: number; neutralFills: number; accentFills: number };
}

const SHAPES = new Set(["rect", "ellipse", "polygon", "star", "path"]);
const colorsOf = (p: Paint): string[] => (p.type === "none" ? [] : p.type === "solid" ? [p.color] : p.stops.map((s) => s.color));
const alphaOf = (c: string) => (isColor(c) ? parseColor(c).a : 1);
const shows = (p: Paint) => colorsOf(p).some((c) => alphaOf(c) > 0);
const isPaper = (c: string, rule: Rule) => classify(c, rule) === "paper" && alphaOf(c) >= 1;
const isClosed = (n: AnimaNode) => n.type !== "path" || n.closed || n.subpaths.some((s) => s.closed);

// Key times are model output (a reply in ms makes a 2000 s clip): the frame grid is strided down to this many.
const MAX_GRID_FRAMES = 600;

/**
 * Each animation's frames at doc.fps up to its end (strided when over MAX_GRID_FRAMES), plus its key times and the
 * midpoints between them, which a smooth player can show between frames.
 */
function sampleTimes(doc: AnimaDocument): { times: { anim: string | null; t: number }[]; capped: string[] } {
  if (!doc.animations.length) return { times: [{ anim: null, t: 0 }], capped: [] };
  const capped: string[] = [];
  const times = doc.animations.flatMap((a) => {
    const keys = [...new Set([0, ...a.tracks.flatMap((t) => t.keys.map((k) => k.time))])].sort((x, y) => x - y);
    const count = doc.fps > 0 ? Math.floor(a.duration * doc.fps) + 1 : 0;
    if (count > MAX_GRID_FRAMES) capped.push(`${a.id}: ${count} frames strided to ${MAX_GRID_FRAMES}`);
    const grid = count > MAX_GRID_FRAMES ? Array.from({ length: MAX_GRID_FRAMES }, (_, i) => (i * a.duration) / (MAX_GRID_FRAMES - 1)) : Array.from({ length: count }, (_, i) => i / doc.fps);
    const all = [...new Set([...grid, a.duration, ...keys.flatMap((k, i) => (i ? [(keys[i - 1]! + k) / 2, k] : [k]))].map((t) => +t.toFixed(6)))];
    return all.sort((x, y) => x - y).map((t) => ({ anim: a.id, t }));
  });
  return { times, capped };
}

/** Nodes the renderer draws, with their effective opacity: hidden, fully transparent and clip-mask nodes are skipped. */
function drawn(doc: AnimaDocument): { node: AnimaNode; opacity: number }[] {
  const out: { node: AnimaNode; opacity: number }[] = [];
  const visit = (id: string, inherited: number) => {
    const n = doc.nodes[id];
    if (!n || !n.visible || inherited * n.opacity <= 0) return;
    const opacity = inherited * n.opacity;
    out.push({ node: n, opacity });
    if (n.type === "group") (n.clip && n.children.length > 1 ? n.children.slice(1) : n.children).forEach((c) => visit(c, opacity));
  };
  doc.root.forEach((id) => visit(id, 1));
  return out;
}

function drawnPaints(n: AnimaNode): { role: Role; paint: Paint }[] {
  if (n.type === "group" || n.type === "image") return [];
  const stroke = n.stroke && n.stroke.width > 0 ? [{ role: "stroke" as const, paint: n.stroke.paint }] : [];
  if (n.type === "text") return [{ role: "text", paint: n.fill }, ...stroke];
  return [...(isClosed(n) ? [{ role: "fill" as const, paint: n.fill }] : []), ...stroke];
}

function paintIssue(u: PaintUse, mode: Mode): IssueKind | null {
  if (u.role === "shadow") return null;
  if (u.role === "fill" && isColor(u.color) && rgbHex(u.color) === DEFAULT_FILL) return "defaultFill";
  if (u.role === "fill" && u.cls === "paper") return "paperFill";
  if ((u.role === "fill" ? fillClasses(mode) : ["ink"]).includes(u.cls)) return null;
  return allowed(mode).has(u.cls) ? "wrongRole" : "offPalette";
}

interface FrameScan {
  issues: Issue[];
  paints: PaintUse[];
  missing: string[];
  openFills: string[];
}

function scanFrame(doc: AnimaDocument, mode: Mode, rule: Rule, label: string): FrameScan {
  const scan: FrameScan = { issues: [], paints: [], missing: [], openFills: [] };
  const add = (kind: IssueKind, node: string, detail: string) => scan.issues.push({ kind, node, detail: `${detail} (${label})` });
  if (!isPaper(doc.background, rule)) scan.issues.push({ kind: "background", detail: `artboard ${doc.background} is not paper (${label})` });
  for (const { node: n, opacity } of drawn(doc)) {
    if (n.type === "image") add("raster", n.id, "image node");
    if (n.blur > 0 || n.shadow) add("effect", n.id, n.blur > 0 ? `blur ${n.blur}` : "shadow");
    if (n.type !== "group" && opacity < 1) add("alpha", n.id, `opacity ${+opacity.toFixed(3)}`);
    if (n.shadow) scan.paints.push({ node: n.id, role: "shadow", color: n.shadow.color, cls: classify(n.shadow.color, rule) });
    const paints = drawnPaints(n);
    for (const { role, paint } of paints) {
      if (paint.type === "linear" || paint.type === "radial") add("gradient", n.id, `${role} ${paint.type}`);
      for (const color of colorsOf(paint).filter((c) => alphaOf(c) > 0)) {
        const u: PaintUse = { node: n.id, role, color, cls: classify(color, rule) };
        scan.paints.push(u);
        if (alphaOf(color) < 1) add("alpha", n.id, `${role} ${color}`);
        const kind = paintIssue(u, mode);
        if (kind) add(kind, n.id, `${role} ${color} (${u.cls})`);
      }
    }
    if (!SHAPES.has(n.type)) continue;
    if (!paints.some((p) => shows(p.paint))) scan.missing.push(n.id);
    if (!isClosed(n) && shows(n.fill)) scan.openFills.push(n.id);
  }
  return scan;
}

const issueKey = (i: Issue) => `${i.kind}|${i.node}|${i.detail.replace(/ \([^()]*\)$/, "")}`;

/**
 * Scores what is drawn: every sampled frame (see sampleTimes), both as authored and, when doc.style sets a tone,
 * as the tone renders it; a prompt passes the palette only if both do. Frames are scanned one at a time.
 */
export function checkDocument(doc: AnimaDocument, mode: Mode, rule: Rule): DocCheck {
  const tone = docStyle(doc).tone;
  const { times, capped } = sampleTimes(doc);
  const found = new Map<string, Issue>();
  const paintsBy = new Map<string, PaintUse>();
  const missing = new Set<string>();
  const openFills = new Set<string>();
  const counts = { shapes: 0, unfilled: 0, neutralFills: 0, accentFills: 0 };
  const keep = (i: Issue) => found.has(issueKey(i)) || found.set(issueKey(i), i);
  times.forEach(({ anim, t }, n) => {
    const frame = evaluateFrame(doc, t, anim);
    const label = anim ? `${anim}@${+t.toFixed(3)}` : "t=0";
    const scan = scanFrame(frame, mode, rule, label);
    scan.issues.filter((i) => PALETTE_KINDS.has(i.kind)).forEach(keep);
    if (tone !== "color") scanFrame(toned(frame), mode, rule, `${label}, rendered in tone ${tone}`).issues.filter((i) => PALETTE_KINDS.has(i.kind)).forEach(keep);
    for (const u of scan.paints) paintsBy.set(`${u.node}|${u.role}|${u.color}`, u);
    scan.missing.forEach((id) => missing.add(id));
    scan.openFills.forEach((id) => openFills.add(id));
    if (n > 0) return;
    for (const { node } of drawn(frame)) {
      if (!SHAPES.has(node.type)) continue;
      counts.shapes++;
      if (isClosed(node) && !shows(node.fill)) counts.unfilled++;
    }
  });
  const paints = [...paintsBy.values()];
  const hasFill = (cls: PaintClass) => new Set(paints.filter((u) => u.role === "fill" && u.cls === cls).map((u) => u.node)).size;
  counts.neutralFills = hasFill("neutral");
  counts.accentFills = hasFill("accent");
  for (const id of missing) keep({ kind: "missingStroke", node: id, detail: `${doc.nodes[id]?.name ?? id} draws neither fill nor stroke` });
  if (!paints.some((u) => u.role === "stroke" && u.cls === "ink")) keep({ kind: "noInk", detail: "no ink stroke" });
  if (MODES[mode].neutral && !counts.neutralFills) keep({ kind: "noShading", detail: "no neutral fill" });
  if (MODES[mode].accent && !counts.accentFills) keep({ kind: "noAccent", detail: "no accent fill" });
  if ((MODES[mode].accent && tone !== "color") || (MODES[mode].neutral && tone === "ink")) keep({ kind: "toneConflict", detail: `tone ${tone} draws the requested ${MODES[mode].accent ? "accent" : "shading"} away` });
  const notes = [...[...openFills].map((id) => `fill on open path ${id} (not drawn)`), ...capped.map((c) => `framesCapped ${c}`)];
  const issues = [...found.values()];
  const palettePass = !issues.some((i) => PALETTE_KINDS.has(i.kind));
  const structurePass = !issues.some((i) => !PALETTE_KINDS.has(i.kind));
  return { palettePass, structurePass, pass: palettePass && structurePass, tone, frames: times.length, issues, notes, paints, counts };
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
