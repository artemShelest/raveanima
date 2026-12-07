import { evaluateFrame } from "./animation.js";
import { formatColor, fromOklch, isColor, parseColor, toOklch } from "./color.js";
import { docStyle, toned } from "./style.js";
import type { AnimaDocument, AnimaNode, Color, Paint } from "./types.js";

export const INK_STYLES = ["auto", "strokes", "strokes-accent", "strokes-shades", "strokes-shades-accent"] as const;
export type InkStyle = (typeof INK_STYLES)[number];
export type InkMode = Exclude<InkStyle, "auto">;
export const INK_MODES: Record<InkMode, { neutral: boolean; accent: boolean }> = {
  strokes: { neutral: false, accent: false },
  "strokes-accent": { neutral: false, accent: true },
  "strokes-shades": { neutral: true, accent: false },
  "strokes-shades-accent": { neutral: true, accent: true },
};

// The sample colours of docs/INK_STYLE_EXPERIMENTS.md, used as the first iteration's finite swatches.
export const INK_SWATCHES = { ink: "#202020", neutral: ["#b0b0b0", "#707070"], paper: "#ffffff" } as const;
export const DEFAULT_ACCENT = "#c44b35";
const SAMPLE_DARK_ACCENT = "#913629";

export type PaintClass = "ink" | "neutral" | "accent" | "paper" | "other";
export type InkPalette = Record<Exclude<PaintClass, "other">, Color[]>;

const opaqueHex = (c: Color) => formatColor({ ...parseColor(c), a: 1 }).toLowerCase();

const DARKEN = (() => {
  const [base, dark] = [toOklch(DEFAULT_ACCENT), toOklch(SAMPLE_DARK_ACCENT)];
  return { l: dark.l / base.l, c: dark.c / base.c, h: dark.h - base.h };
})();

/** The darker accent keeps the sample pair's OKLCH relation: lightness and chroma scaled, hue shifted by the same amounts. */
export function darkerAccent(base: Color): Color {
  const { l, c, h } = toOklch(base);
  return fromOklch({ l: l * DARKEN.l, c: c * DARKEN.c, h: (h + DARKEN.h + 360) % 360 });
}

export function inkPalette(accent: Color = DEFAULT_ACCENT): InkPalette {
  if (!isColor(accent)) throw new Error(`accent: "${accent}" is not a colour; use #rrggbb, e.g. ${DEFAULT_ACCENT}`);
  const shades = [opaqueHex(accent), darkerAccent(accent)];
  const { ink, neutral, paper } = INK_SWATCHES;
  const clash = shades.find((c) => [ink, ...neutral, paper].includes(c as never));
  if (clash) throw new Error(`accent: ${accent} gives ${clash}, already the ink, a neutral or paper; pick a colour, e.g. ${DEFAULT_ACCENT}`);
  return { ink: [ink], neutral: [...neutral], accent: shades, paper: [paper] };
}

export type Classifier = (color: string) => PaintClass;

/** Alpha is ignored (flagged separately); a string that is not a hex colour is "other". */
export function swatchClassifier(palette: InkPalette): Classifier {
  return (color) => {
    if (!isColor(color)) return "other";
    const hex = opaqueHex(color);
    return (Object.keys(palette) as (keyof InkPalette)[]).find((k) => palette[k].includes(hex)) ?? "other";
  };
}

export function fillClasses(mode: InkMode): PaintClass[] {
  const m = INK_MODES[mode];
  return [...(m.neutral ? (["neutral"] as const) : []), ...(m.accent ? (["accent"] as const) : [])];
}

export type PaintRole = "fill" | "knockout" | "stroke" | "text" | "background" | "effect" | "opacity" | "image";
export type PaintIssueKind = "offPalette" | "wrongRole" | "paperFill" | "defaultFill" | "gradient" | "effect" | "alpha" | "raster" | "background";

/** Swatches a role may use; fill and stroke may also be none. Effects, partial opacity and images allow nothing. */
export function roleSwatches(mode: InkMode, role: PaintRole, palette: InkPalette): Color[] {
  if (role === "fill") return fillClasses(mode).flatMap((k) => palette[k as keyof InkPalette]);
  if (role === "knockout") return palette.paper;
  if (role === "stroke" || role === "text") return palette.ink;
  if (role === "background") return palette.paper;
  return [];
}

export interface PaintIssue {
  kind: PaintIssueKind;
  /** Null for the artboard background. */
  nodeId: string | null;
  name: string;
  role: PaintRole;
  /** The colour, or what was drawn: "linear gradient", "blur 4", "shadow #00000080", "opacity 0.5". */
  paint: string;
  cls?: PaintClass;
  /** First sampled frame showing it: "t=0" or "<animation id>@<seconds>", plus ", rendered in tone <tone>". */
  at: string;
}

export interface PaintUse {
  nodeId: string;
  role: "fill" | "knockout" | "stroke" | "text";
  color: Color;
  cls: PaintClass;
}

export interface PaintCheck {
  issues: PaintIssue[];
  /** Every visible colour drawn, once per node, role and colour. */
  uses: PaintUse[];
  /** Not failures: a fill on an open path (drawn by no renderer or export), a strided frame grid. */
  notes: string[];
  frames: number;
}

export const paintIssueKey = (i: PaintIssue) => `${i.kind}|${i.nodeId ?? ""}|${i.role}|${i.paint}`;

const DEFAULT_FILL = "#ff3b2e";
// Key times are model output (a reply in ms makes a 2000 s clip): the frame grid is strided down to this many.
export const MAX_GRID_FRAMES = 600;

export interface SampleTime {
  anim: string | null;
  t: number;
}

const GEOMETRY = new Set(["width", "height", "cornerRadius", "radius", "innerRadius", "sides", "points", "trimStart", "trimEnd", "trimOffset", "fontSize"]);
const paintTrack = (prop: string) => !prop.startsWith("transform.") && !GEOMETRY.has(prop);

// Per-frame evaluation clones the document: dropping path points and the tracks that cannot change a paint keeps
// that cheap without changing any paint, visibility or effect.
function paintView(doc: AnimaDocument): AnimaDocument {
  const nodes = Object.fromEntries(
    Object.entries(doc.nodes).map(([id, n]) => [id, n.type === "path" ? { ...n, points: [], subpaths: n.subpaths.map((c) => ({ points: [], closed: c.closed })) } : n]),
  );
  return { ...doc, nodes, animations: doc.animations.map((a) => ({ ...a, tracks: a.tracks.filter((t) => paintTrack(t.prop)) })) };
}

/**
 * For each animation with a paint-affecting track: its frames at doc.fps up to its end (strided when over
 * MAX_GRID_FRAMES), plus its key times and the midpoints between them, which a smooth player can show between
 * frames. Any other animation draws its paints as at t = 0.
 */
export function paintSampleTimes(doc: AnimaDocument): { times: SampleTime[]; capped: string[] } {
  if (!doc.animations.length) return { times: [{ anim: null, t: 0 }], capped: [] };
  const capped: string[] = [];
  const times = doc.animations.flatMap((a) => {
    const tracks = a.tracks.filter((t) => paintTrack(t.prop));
    if (!tracks.length) return [{ anim: a.id, t: 0 }];
    const keys = [...new Set([0, ...tracks.flatMap((t) => t.keys.map((k) => k.time))])].sort((x, y) => x - y);
    const count = doc.fps > 0 ? Math.floor(a.duration * doc.fps) + 1 : 0;
    if (count > MAX_GRID_FRAMES) capped.push(`${a.id}: ${count} frames strided to ${MAX_GRID_FRAMES}`);
    const grid = count > MAX_GRID_FRAMES ? Array.from({ length: MAX_GRID_FRAMES }, (_, i) => (i * a.duration) / (MAX_GRID_FRAMES - 1)) : Array.from({ length: count }, (_, i) => i / doc.fps);
    const all = [...new Set([...grid, a.duration, ...keys.flatMap((k, i) => (i ? [(keys[i - 1]! + k) / 2, k] : [k]))].map((t) => +t.toFixed(6)))];
    return all.sort((x, y) => x - y).map((t) => ({ anim: a.id, t }));
  });
  return { times, capped };
}

/** Nodes the renderer draws, with their effective opacity: hidden, fully transparent and clip-mask nodes are skipped. */
export function drawnNodes(doc: AnimaDocument): { node: AnimaNode; opacity: number }[] {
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

export const isClosedShape = (n: AnimaNode) => n.type !== "path" || n.closed || n.subpaths.some((s) => s.closed);
// A closed two-point path is a line: it has no inside to see through or to fill.
export const hasInside = (n: AnimaNode) =>
  n.type === "path" ? [{ closed: n.closed, points: n.points }, ...n.subpaths].some((c) => c.closed && c.points.length > 2) : n.type !== "group" && n.type !== "text" && n.type !== "image";
/** A paper fill on such a shape is a knockout (docs/INK_STYLE_EXPERIMENTS.md#occlusion). */
export const isKnockoutShape = (n: AnimaNode) => hasInside(n) && strokeShows(n);
const strokeShows = (n: AnimaNode) => !!n.stroke && n.stroke.width > 0 && paintShows(n.stroke.paint);

/** Fills count only on closed shapes, as every renderer and export draws them. */
export function nodePaints(n: AnimaNode): { role: PaintUse["role"]; paint: Paint }[] {
  if (n.type === "group" || n.type === "image") return [];
  const stroke = n.stroke && n.stroke.width > 0 ? [{ role: "stroke" as const, paint: n.stroke.paint }] : [];
  if (n.type === "text") return [{ role: "text", paint: n.fill }, ...stroke];
  return [...(isClosedShape(n) ? [{ role: "fill" as const, paint: n.fill }] : []), ...stroke];
}

export const paintColors = (p: Paint): Color[] => (p.type === "none" ? [] : p.type === "solid" ? [p.color] : p.stops.map((s) => s.color));
const alphaOf = (c: string) => (isColor(c) ? parseColor(c).a : 1);
export const paintShows = (p: Paint) => paintColors(p).some((c) => alphaOf(c) > 0);

function colorIssue(role: PaintUse["role"], color: Color, cls: PaintClass, mode: InkMode): PaintIssueKind | null {
  if (role === "knockout") return null;
  if ((role === "fill" ? fillClasses(mode) : ["ink"]).includes(cls)) return null;
  if (role === "fill" && isColor(color) && opaqueHex(color) === DEFAULT_FILL) return "defaultFill";
  if (role === "fill" && cls === "paper") return "paperFill";
  return ["ink", ...fillClasses(mode)].includes(cls) ? "wrongRole" : "offPalette";
}

function scanFrame(doc: AnimaDocument, mode: InkMode, classify: Classifier, at: string, insides: ReadonlySet<string>, out: { issues: PaintIssue[]; uses: PaintUse[]; openFills: string[] }): void {
  const add = (kind: PaintIssueKind, n: AnimaNode | null, role: PaintRole, paint: string, cls?: PaintClass) => out.issues.push({ kind, nodeId: n?.id ?? null, name: n?.name ?? "artboard", role, paint, ...(cls ? { cls } : {}), at });
  const bg = classify(doc.background);
  if (bg !== "paper" || alphaOf(doc.background) < 1) add("background", null, "background", doc.background, bg);
  for (const { node: n, opacity } of drawnNodes(doc)) {
    if (n.type === "image") add("raster", n, "image", "image");
    if (n.blur > 0) add("effect", n, "effect", `blur ${n.blur}`);
    if (n.shadow) add("effect", n, "effect", `shadow ${n.shadow.color}`);
    if (n.type !== "group" && opacity < 1) add("alpha", n, "opacity", `opacity ${+opacity.toFixed(3)}`);
    const knockout = n.fill.type === "solid" && insides.has(n.id) && strokeShows(n);
    for (const { role: drawnAs, paint } of nodePaints(n)) {
      if (paint.type === "linear" || paint.type === "radial") add("gradient", n, drawnAs, `${paint.type} gradient`);
      for (const color of paintColors(paint).filter((c) => alphaOf(c) > 0)) {
        const cls = classify(color);
        const role = drawnAs === "fill" && knockout && cls === "paper" ? "knockout" : drawnAs;
        out.uses.push({ nodeId: n.id, role, color, cls });
        if (alphaOf(color) < 1) add("alpha", n, role, color, cls);
        const kind = colorIssue(role, color, cls, mode);
        if (kind) add(kind, n, role, color, cls);
      }
    }
    if (!isClosedShape(n) && paintShows(n.fill)) out.openFills.push(n.id);
  }
}

/**
 * Each frame is scanned as authored and, when doc.style sets a tone, as the tone renders it. `times` (default
 * paintSampleTimes) may name animations the document lacks; those are skipped.
 */
export function checkPaintRoles(doc: AnimaDocument, mode: InkMode, opts: { accent?: Color; classify?: Classifier; times?: SampleTime[] } = {}): PaintCheck {
  const classify = opts.classify ?? swatchClassifier(inkPalette(opts.accent));
  const tone = docStyle(doc).tone;
  const sampled = paintSampleTimes(doc);
  const known = (s: SampleTime) => (s.anim === null ? !doc.animations.length : doc.animations.some((a) => a.id === s.anim));
  const given = opts.times?.filter(known) ?? [];
  const times = given.length ? given : sampled.times;
  const view = paintView(doc);
  const insides = new Set(Object.values(doc.nodes).filter(hasInside).map((n) => n.id));
  const issues = new Map<string, PaintIssue>();
  const uses = new Map<string, PaintUse>();
  const openFills = new Set<string>();
  for (const { anim, t } of times) {
    const frame = evaluateFrame(view, t, anim);
    const label = anim ? `${anim}@${+t.toFixed(3)}` : "t=0";
    const scans = [{ doc: frame, at: label }, ...(tone !== "color" ? [{ doc: toned(frame), at: `${label}, rendered in tone ${tone}` }] : [])];
    scans.forEach((s, i) => {
      const out = { issues: [] as PaintIssue[], uses: [] as PaintUse[], openFills: [] as string[] };
      scanFrame(s.doc, mode, classify, s.at, insides, out);
      out.issues.forEach((x) => issues.has(paintIssueKey(x)) || issues.set(paintIssueKey(x), x));
      if (i > 0) return;
      out.uses.forEach((u) => uses.set(`${u.nodeId}|${u.role}|${u.color}`, u));
      out.openFills.forEach((id) => openFills.add(id));
    });
  }
  const notes = [...[...openFills].map((id) => `fill on open path ${id} (not drawn)`), ...sampled.capped.map((c) => `framesCapped ${c}`)];
  return { issues: [...issues.values()], uses: [...uses.values()], notes, frames: times.length };
}
