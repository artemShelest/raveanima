import { formatColor, parseColor } from "./color.js";
import { defaultTransform } from "./doc.js";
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

export const BOIL_MAX = 10;
export const SEED_MAX = 2 ** 31 - 1;
export const DEFAULT_STYLE: Readonly<Required<DocStyle>> = { cadence: 1, tone: "color", boil: 0, seed: 0 };

const inRange = (v: unknown, max: number): v is number => typeof v === "number" && v >= 0 && v <= max;

export function docStyle(doc: AnimaDocument): Required<DocStyle> {
  const s = doc.style;
  return {
    cadence: CADENCES.includes(s?.cadence as Cadence) ? s!.cadence! : 1,
    tone: TONES.includes(s?.tone as Tone) ? s!.tone! : "color",
    boil: inRange(s?.boil, BOIL_MAX) ? s!.boil! : 0,
    seed: inRange(s?.seed, SEED_MAX) && Number.isInteger(s!.seed) ? s!.seed! : 0,
  };
}

/** Animation-local time of the drawing shown at local time `t`: the start of its cadence-frame hold; `end` (the clip's last pose) always shows. */
export function heldTime(doc: AnimaDocument, t: number, end: number): number {
  const n = docStyle(doc).cadence;
  if (n === 1 || !(doc.fps > 0) || t >= end) return t;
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
const colorsOf = (p: Paint) => (p.type === "none" ? [] : p.type === "solid" ? [p.color] : p.stops.map((st) => st.color));
const dark = (p: Paint) => {
  const colors = colorsOf(p);
  return colors.length > 0 && colors.reduce((sum, c) => sum + luma(c), 0) / colors.length < INK_DARK * 255;
};
const inkFor = (p: Paint) => (dark(p) ? ink : paper);
const banded = (s: Stroke | null): s is Stroke => strokes(s) && s.width > INK_THICK && !dark(s.paint);
const shape = (n: AnimaNode) => n.type !== "group" && n.type !== "image" && n.type !== "text";

export const bandId = (id: string) => `${id}-band`;
export const bandGroupId = (id: string) => `${id}-inked`;
export const isBandGroup = (n: AnimaNode) => n.type === "group" && n.id === bandGroupId(n.children[1] ?? "");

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

/** Stroke alpha a band's group carries so its strokes draw opaque; 1 when that would not be exact (a fill shows under them, or alpha varies). */
export function bandFold(n: AnimaNode): number {
  if (!n.stroke || (closed(n) && paints(n.fill))) return 1;
  const alphas = colorsOf(n.stroke.paint).map((c) => parseColor(c).a);
  return alphas.length > 0 && alphas.every((a) => a === alphas[0]) ? alphas[0]! : 1;
}

// A light thick stroke draws as a group, in the node's place with its transform, opacity and blur, of its black band
// under the node with that stroke in white: composited first, so a fade does not show the band through the white.
function bandGroup(n: AnimaNode, inked: AnimaNode): AnimaNode[] {
  if (!shape(n) || !banded(n.stroke) || !inked.stroke) return [];
  const fold = bandFold(n);
  const opaque = (f: (c: Color) => Color) => (fold === 1 ? f : (c: Color) => formatColor({ ...parseColor(f(c)), a: 1 }));
  const id = bandGroupId(n.id);
  const line = { ...n, id: bandId(n.id), parent: id, transform: defaultTransform(), opacity: 1, blur: 0, fill: { type: "none" as const }, stroke: { ...n.stroke, paint: mapPaint(n.stroke.paint, opaque(ink)), width: n.stroke.width + 2 * INK_LINE }, shadow: null };
  const own = { ...inked, parent: id, transform: defaultTransform(), opacity: 1, blur: 0, stroke: { ...inked.stroke, paint: mapPaint(n.stroke.paint, opaque(paper)) } };
  const group: AnimaNode = { type: "group", id, name: n.name, parent: n.parent, visible: n.visible, locked: n.locked, opacity: n.opacity * fold, transform: n.transform, fill: { type: "none" }, stroke: null, blur: n.blur, shadow: null, children: [line.id, n.id], clip: false };
  return [group, line, own];
}

function inkDoc(doc: AnimaDocument): AnimaDocument {
  const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([id, n]) => [id, inkNode(n)]));
  const masks = new Set(Object.values(doc.nodes).flatMap((n) => (n.type === "group" && n.clip && n.children.length > 1 ? [n.children[0]!] : [])));
  const added = Object.values(doc.nodes).flatMap((n) => (masks.has(n.id) ? [] : bandGroup(n, nodes[n.id]!)));
  if (!added.length) return { ...doc, background: paper(doc.background), nodes };
  for (const n of added) nodes[n.id] = n;
  const wrap = (ids: string[]) => ids.map((id) => (nodes[bandGroupId(id)] ? bandGroupId(id) : id));
  const groups = new Set(added.flatMap((n) => (n.type === "group" ? [n.id] : [])));
  for (const n of Object.values(nodes)) if (n.type === "group" && !groups.has(n.id)) nodes[n.id] = { ...n, children: wrap(n.children) };
  return { ...doc, background: paper(doc.background), nodes, root: wrap(doc.root) };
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
