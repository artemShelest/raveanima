import { formatColor, parseColor } from "./color.js";
import type { AnimaDocument, AnimaNode, Cadence, Color, DocStyle, Paint, Stroke, Tone } from "./types.js";

export const CADENCES: readonly Cadence[] = [1, 2, 3];
export const TONES: readonly Tone[] = ["color", "mono", "ink"];
export const PAPER: Color = "#ffffff";
export const INK: Color = "#000000";
/** Outline width ink gives a filled shape without a stroke, in the shape's local units like an authored stroke. */
export const INK_LINE = 3;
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

function inkNode(n: AnimaNode): AnimaNode {
  const stroke = n.stroke && { ...n.stroke, paint: mapPaint(n.stroke.paint, ink) };
  if (n.type === "group" || n.type === "image") return { ...n, shadow: null };
  if (n.type === "text") return { ...n, fill: mapPaint(n.fill, ink), stroke, shadow: null };
  const outline = !strokes(stroke) && closed(n) && paints(n.fill);
  return {
    ...n,
    fill: mapPaint(n.fill, paper),
    stroke: outline ? { paint: { type: "solid", color: INK }, width: INK_LINE, join: "round", cap: "round" } : stroke,
    shadow: null,
  };
}

/** The evaluated document as its tone draws it; the input is not modified. */
export function toned(doc: AnimaDocument): AnimaDocument {
  const { tone } = docStyle(doc);
  if (tone === "color") return doc;
  const node = tone === "mono" ? monoNode : inkNode;
  return {
    ...doc,
    background: tone === "mono" ? grey(doc.background) : paper(doc.background),
    nodes: Object.fromEntries(Object.entries(doc.nodes).map(([id, n]) => [id, node(n)])),
  };
}

/** How the tone maps a keyed colour of `prop` on `node`, or null when it leaves it alone. */
export function toneColor(tone: Tone, node: AnimaNode, prop: string): ((c: Color) => Color) | null {
  if (tone === "color" || !["fill.color", "stroke.paint.color", "shadow.color"].includes(prop)) return null;
  if (tone === "mono") return grey;
  return prop === "fill.color" && node.type !== "text" ? paper : ink;
}

/** CSS filter for image nodes (canvas ctx.filter); exportSvg builds the same with SVG primitives. */
export function imageFilter(tone: Tone): string | null {
  if (tone === "color") return null;
  return tone === "mono" ? "grayscale(1)" : `grayscale(1) contrast(${INK_CONTRAST})`;
}
