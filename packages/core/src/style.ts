import { formatColor, parseColor } from "./color.js";
import type { AnimaDocument, AnimaNode, Cadence, Color, DocStyle, Paint, Stroke, Tone } from "./types.js";

export const CADENCES: readonly Cadence[] = [1, 2, 3];
export const TONES: readonly Tone[] = ["color", "mono", "ink"];
export const PAPER: Color = "#ffffff";
export const INK: Color = "#000000";
/** Outline width ink gives a light filled shape without a stroke, in the shape's local units like an authored stroke. */
export const INK_LINE = 3;
/** Ink draws a fill or thick stroke black below this luma (fraction of white), white with an outline from it up. */
export const INK_DARK = 0.25;
/** Strokes wider than this (local units) are shapes to ink: a light one becomes a white band outlined by INK_LINE. */
export const INK_THICK = 8;
/** Rec. 709 luma weights, applied to sRGB-encoded channels as CSS grayscale() does. */
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** CSS contrast() factor that turns a greyscale image into black and white at 50 % grey in ink. */
export const INK_CONTRAST = 100;

export function docStyle(doc: AnimaDocument): Required<DocStyle> {
  const s = doc.style;
  return {
    cadence: CADENCES.includes(s?.cadence as Cadence) ? s!.cadence! : 1,
    tone: TONES.includes(s?.tone as Tone) ? s!.tone! : "color",
  };
}

/** Animation-local time of the drawing shown at local time `t`: the start of its cadence-frame hold. */
export function heldTime(doc: AnimaDocument, t: number): number {
  const n = docStyle(doc).cadence;
  if (n === 1 || !(doc.fps > 0)) return t;
  const frame = Math.floor(t * doc.fps + 1e-6);
  return Math.min(t, (frame - (frame % n)) / doc.fps);
}

/** 0..255. */
export function luma(c: Color): number {
  const { r, g, b } = parseColor(c);
  return LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
}

const level = (c: Color, v: number): Color => formatColor({ r: v, g: v, b: v, a: parseColor(c).a });
const grey = (c: Color) => level(c, luma(c));
const paper = (c: Color) => level(c, 255);
const ink = (c: Color) => level(c, 0);

function mapPaint(p: Paint, f: (c: Color) => Color): Paint {
  if (p.type === "none") return p;
  if (p.type === "solid") return { ...p, color: f(p.color) };
  return { ...p, stops: p.stops.map((s) => ({ ...s, color: f(s.color) })) };
}

const paints = (p: Paint) => (p.type === "solid" ? parseColor(p.color).a > 0 : p.type !== "none" && p.stops.some((s) => parseColor(s.color).a > 0));
const strokes = (s: Stroke | null): s is Stroke => !!s && s.width > 0 && paints(s.paint);
const closed = (n: AnimaNode) => n.type !== "path" || n.closed || n.subpaths.some((c) => c.closed);

function monoNode(n: AnimaNode): AnimaNode {
  return {
    ...n,
    fill: mapPaint(n.fill, grey),
    stroke: n.stroke && { ...n.stroke, paint: mapPaint(n.stroke.paint, grey) },
    shadow: n.shadow && { ...n.shadow, color: grey(n.shadow.color) },
  };
}

/** Gradients count by the plain average of their stops' luma. */
const dark = (p: Paint) => {
  const colors = p.type === "none" ? [] : p.type === "solid" ? [p.color] : p.stops.map((st) => st.color);
  return colors.length > 0 && colors.reduce((sum, c) => sum + luma(c), 0) / colors.length < INK_DARK * 255;
};
const inkFor = (p: Paint) => (dark(p) ? ink : paper);
const banded = (s: Stroke | null): s is Stroke => strokes(s) && s.width > INK_THICK && !dark(s.paint);
const shape = (n: AnimaNode) => n.type !== "group" && n.type !== "image" && n.type !== "text";

export const bandId = (id: string) => `${id}-band`;

function inkNode(n: AnimaNode): AnimaNode {
  const stroke = n.stroke && { ...n.stroke, paint: mapPaint(n.stroke.paint, banded(n.stroke) && shape(n) ? paper : ink) };
  if (n.type === "group" || n.type === "image") return { ...n, shadow: null };
  if (n.type === "text") return { ...n, fill: mapPaint(n.fill, ink), stroke, shadow: null };
  const outline = !strokes(stroke) && closed(n) && paints(n.fill) && !dark(n.fill);
  return {
    ...n,
    fill: mapPaint(n.fill, inkFor(n.fill)),
    stroke: outline ? { paint: { type: "solid", color: INK }, width: INK_LINE, join: "round", cap: "round" } : stroke,
    shadow: null,
  };
}

function band(n: AnimaNode): AnimaNode | null {
  if (!shape(n) || !banded(n.stroke)) return null;
  return { ...n, id: bandId(n.id), fill: { type: "none" }, stroke: { ...n.stroke, paint: mapPaint(n.stroke.paint, ink), width: n.stroke.width + 2 * INK_LINE }, shadow: null };
}

// A light thick stroke draws as its black band (a node drawn just below it) under its own stroke in white.
function inkDoc(doc: AnimaDocument): AnimaDocument {
  const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([id, n]) => [id, inkNode(n)]));
  const bands = new Map(Object.values(doc.nodes).flatMap((n) => band(n) ?? []).map((b) => [b.id, b]));
  if (!bands.size) return { ...doc, background: paper(doc.background), nodes };
  const below = (ids: string[], mask: boolean) => ids.flatMap((id, i) => (bands.has(bandId(id)) && !(mask && i === 0) ? [bandId(id), id] : [id]));
  for (const b of bands.values()) nodes[b.id] = b;
  for (const n of Object.values(nodes)) if (n.type === "group") nodes[n.id] = { ...n, children: below(n.children, n.clip && n.children.length > 1) };
  return { ...doc, background: paper(doc.background), nodes, root: below(doc.root, false) };
}

/** The evaluated document as its tone draws it; the input is not modified. */
export function toned(doc: AnimaDocument): AnimaDocument {
  const { tone } = docStyle(doc);
  if (tone === "color") return doc;
  if (tone === "ink") return inkDoc(doc);
  return { ...doc, background: grey(doc.background), nodes: Object.fromEntries(Object.entries(doc.nodes).map(([id, n]) => [id, monoNode(n)])) };
}

/** How the tone maps a keyed colour of `prop` on `node`, or null when it leaves it alone. */
export function toneColor(tone: Tone, node: AnimaNode, prop: string): ((c: Color) => Color) | null {
  if (tone === "color" || !["fill.color", "stroke.paint.color", "shadow.color"].includes(prop)) return null;
  if (tone === "mono") return grey;
  const byLightness = (c: Color) => inkFor({ type: "solid", color: c })(c);
  if (prop === "fill.color") return node.type === "text" ? ink : byLightness;
  return prop === "stroke.paint.color" && shape(node) && (node.stroke?.width ?? 0) > INK_THICK ? byLightness : ink;
}

/** What ink decides for a node from its colours and stroke width: equal keys mean the same black, white and outline choices. */
export function inkChoice(n: AnimaNode): string {
  if (!shape(n)) return "";
  return `${dark(n.fill)}|${strokes(n.stroke)}|${banded(n.stroke)}`;
}

/** CSS filter for image nodes (canvas ctx.filter); exportSvg builds the same with SVG primitives. */
export function imageFilter(tone: Tone): string | null {
  if (tone === "color") return null;
  return tone === "mono" ? "grayscale(1)" : `grayscale(1) contrast(${INK_CONTRAST})`;
}
