import { CSS_TOO_DEEP, elementContours, parseDecls, stripCssComments, SvgWorkLimitError, mulMatrix, parseCss, parseLength, parseSvg, parseTransform, parseXml, rootViewport, type CssRule, type Matrix, type SvgNode, type XmlEl } from "./svg-import.js";
import type { Paint } from "./types.js";

export interface SvgVetLimits {
  maxBytes: number;
  maxElements: number;
  maxDepth: number;
  maxPaths: number;
  maxPoints: number;
  maxAbsCoord: number;
  maxScale: number;
  minDash: number;
  maxCssSelectors: number;
  maxGradientStops: number;
  maxTransformOps: number;
  maxSimpleSelectors: number;
  maxDigitRun: number;
  /** Per attribute value (except `d`, `points` and `style`, which the importer charges by length) and per CSS declaration value. */
  maxAttrLength: number;
  /** Steps `parseSvg` may spend (selector matching, style and paint resolution, contour points). */
  maxImportWork: number;
  /** Attribute and text bytes summed over every element visit, counting `<use>` expansion. */
  maxExpandedBytes: number;
}

export const SVG_VET_LIMITS: SvgVetLimits = {
  maxBytes: 2 * 1024 * 1024,
  maxElements: 10_000,
  maxDepth: 32,
  maxPaths: 5_000,
  maxPoints: 200_000,
  maxAbsCoord: 1e6,
  maxScale: 1e6,
  minDash: 0.01,
  maxCssSelectors: 1_000,
  maxGradientStops: 64,
  maxTransformOps: 64,
  maxSimpleSelectors: 32,
  maxDigitRun: 64,
  maxAttrLength: 4096,
  maxImportWork: 2_000_000,
  maxExpandedBytes: 16 * 1024 * 1024,
};

/** Counts follow `<use>` references, as rendered. */
export interface SvgVetStats {
  bytes: number;
  elements: number;
  depth: number;
  paths: number;
  points: number;
}

export interface SvgVetResult {
  ok: boolean;
  errors: string[];
  stats: SvgVetStats;
}

type Err = (m: string) => void;

const MAX_ERRORS = 20;
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const SVG_NS = new Set(["http://www.w3.org/2000/svg", "http://www.w3.org/1999/xhtml"]);
const ACTIVE = new Set(["script", "foreignobject", "iframe", "embed", "object", "handler", "listener", "animate", "animatemotion", "animatetransform", "animatecolor", "set"]);
const RASTER = new Set(["image", "feimage"]);
const UNSUPPORTED = new Set(["pattern", "marker"]);
const NO_NUMBERS = new Set(["id", "class"]);
const LONG_ATTRS = new Set(["d", "points", "style"]);
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const NUM_G = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g;
const URL_START = /url\(/gi;
const LOCAL_URL = /url\(\s*(['"]?)#[^'"()\\\s]*\1\s*\)/iy;
const CSS_BANNED = /@import|@font-face|@namespace|image-set\(/i;
const DASH_CSS = /stroke-dasharray\s*:\s*([^;}]*)/gi;

class Abort extends Error {}

interface Pt {
  x: number;
  y: number;
}

interface ElInfo {
  at: string;
  tag: string;
  m: Matrix | null;
  shape: { count: number; pts: Pt[] } | null;
  bytes: number;
}

const hasLongValue = (decls: Record<string, string>, lim: SvgVetLimits) => Object.values(decls).some((v) => v.length > lim.maxAttrLength);

function hasDigitRun(s: string, max: number): boolean {
  for (let i = 0, run = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    run = c >= 48 && c <= 57 ? run + 1 : 0;
    if (run > max) return true;
  }
  return false;
}

const lowerLocal = (name: string) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();

/** Gate for untrusted SVG text (model or tracer output) before it is rendered or imported. */
export function vetSvg(src: string, limits: Partial<SvgVetLimits> = {}): SvgVetResult {
  const lim = { ...SVG_VET_LIMITS, ...limits };
  const stats: SvgVetStats = { bytes: new TextEncoder().encode(src).length, elements: 0, depth: 0, paths: 0, points: 0 };
  const errors = new Set<string>();
  const err: Err = (m) => errors.add(m);
  const done = (): SvgVetResult => {
    const all = [...errors];
    return { ok: all.length === 0, errors: all.length > MAX_ERRORS ? [...all.slice(0, MAX_ERRORS), `... and ${all.length - MAX_ERRORS} more`] : all, stats };
  };
  if (stats.bytes > lim.maxBytes) err(`size: ${stats.bytes} bytes exceeds ${lim.maxBytes}`);
  else if (/<!DOCTYPE|<!ENTITY/i.test(src)) err("dtd: DOCTYPE/ENTITY declarations are not allowed");
  else if (/<\?xml-stylesheet/i.test(src)) err("external: <?xml-stylesheet?> is not allowed");
  else if (hasDigitRun(src, lim.maxDigitRun)) err(`number: a run of more than ${lim.maxDigitRun} digits`);
  if (errors.size) return done();
  try {
    vetTree(src, lim, stats, err, errors);
  } catch (e) {
    err(`internal: vetting failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return done();
}

function vetTree(src: string, lim: SvgVetLimits, stats: SvgVetStats, err: Err, errors: Set<string>): void {
  const doc = parseXml(src, (m) => err(`xml: ${m}`));
  const roots = doc.children;
  if (roots.length !== 1 || lowerLocal(roots[0].tag) !== "svg") err(`xml: expected one <svg> root element, found ${roots.map((r) => `<${r.tag}>`).join(", ") || "none"}`);
  if (doc.text.trim()) err("xml: text outside the root element");

  const [, , vw, vh] = roots.length ? rootViewport(roots[0], () => {}).viewBox : [0, 0, 300, 150];
  const ids = new Map<string, XmlEl>();
  const cssRules: CssRule[] = [];
  const info = new Map<XmlEl, ElInfo>();
  const stack = roots.map((el) => ({ el, ns: {} as Record<string, string> }));
  while (stack.length) {
    const { el, ns: parentNs } = stack.pop()!;
    const tag = lowerLocal(el.tag);
    const at = el.attrs.id ? `<${el.tag} id="${el.attrs.id.slice(0, 40)}">` : `<${el.tag}> (element ${info.size + 1})`;
    const decl = Object.entries(el.attrs).filter(([k]) => k.startsWith("xmlns:"));
    const ns = decl.length ? { ...parentNs, ...Object.fromEntries(decl.map(([k, v]) => [k.slice(6), v])) } : parentNs;
    const prefix = el.tag.includes(":") ? el.tag.slice(0, el.tag.indexOf(":")) : "";
    if (prefix && prefix !== "svg" && SVG_NS.has(ns[prefix] ?? "")) err(`namespace: ${at} binds prefix "${prefix}" to the SVG/XHTML namespace`);
    if (el.text.trim() && el.children.length) err(`xml: ${at} mixes text and element content`);
    if (el.attrs.id && !ids.has(el.attrs.id)) ids.set(el.attrs.id, el);
    if (ACTIVE.has(tag)) err(`active: ${at} is not allowed`);
    if (RASTER.has(tag)) err(`raster: ${at} embeds a raster image`);
    if (UNSUPPORTED.has(tag) || (tag === "svg" && el.parent !== doc)) err(`unsupported: ${at} is not allowed`);
    if (tag === "style") {
      checkCss(el.text, at, lim, err, true);
      parseCss(el.text, cssRules, (m) => m === CSS_TOO_DEEP && err(`css: ${at}: ${m}`));
    }
    if (/gradient$/.test(tag) && el.children.filter((c) => lowerLocal(c.tag) === "stop").length > lim.maxGradientStops) err(`elements: ${at} has more than ${lim.maxGradientStops} stops`);
    for (const [name, value] of Object.entries(el.attrs)) {
      if (value.length > lim.maxAttrLength && !LONG_ATTRS.has(lowerLocal(name))) err(`size: ${at} ${name} is longer than ${lim.maxAttrLength} characters`);
      if (lowerLocal(name) === "style" && hasLongValue(parseDecls(value), lim)) err(`size: ${at} style has a declaration value longer than ${lim.maxAttrLength} characters`);
      checkAttr(name, value, at, lim, err);
    }
    let m = el.attrs.transform ? parseTransform(el.attrs.transform, (t) => err(`transform: ${at}: ${t}`)) : null;
    if (tag === "use") m = mulMatrix(m ?? IDENTITY, [1, 0, 0, 1, parseLength(el.attrs.x, vw) ?? 0, parseLength(el.attrs.y, vh) ?? 0]);
    const bytes = Object.entries(el.attrs).reduce((n, [k, v]) => n + k.length + v.length, el.text.length);
    info.set(el, { at, tag, m, bytes, shape: shapeOf(el, tag, vw, vh, (t) => err(`path: ${at}: ${t}`)) });
    for (let i = el.children.length - 1; i >= 0; i--) stack.push({ el: el.children[i], ns });
  }

  if (cssRules.some((r) => hasLongValue(r.decls, lim))) err(`size: a CSS declaration value is longer than ${lim.maxAttrLength} characters`);
  const selectors = cssRules.reduce((n, r) => n + r.parts.length, 0);
  if (selectors > lim.maxCssSelectors) err(`css: ${selectors} compound selectors exceed ${lim.maxCssSelectors}`);
  const simple = (c: CssRule["parts"][number]) => (c.tag ? 1 : 0) + (c.id ? 1 : 0) + c.classes.length;
  if (cssRules.some((r) => r.parts.some((c) => simple(c) > lim.maxSimpleSelectors))) err(`css: a compound selector has more than ${lim.maxSimpleSelectors} simple selectors`);
  try {
    for (const r of roots) walkRendered(r, info, ids, lim, stats, err);
  } catch (e) {
    if (!(e instanceof Abort)) throw e;
    err(e.message);
  }
  if (!errors.size) checkImported(src, lim, err);
}

/** Bounds what the importer actually produces, in the viewport space `import.svg` maps to by default. */
function checkImported(src: string, lim: SvgVetLimits, err: Err): void {
  let res: ReturnType<typeof parseSvg>;
  try {
    res = parseSvg(src, { maxWork: lim.maxImportWork });
  } catch (e) {
    err(e instanceof SvgWorkLimitError ? `work: ${e.message}` : `import: the importer failed: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const [vx, vy, vw] = res.viewBox;
  const k = res.width / vw;
  const ok = (v: number) => Math.abs(v) <= lim.maxAbsCoord;
  const pt = (x: number, y: number) => ok((x - vx) * k) && ok((y - vy) * k);
  const paintOk = (p: Paint) =>
    p.type === "linear" ? pt(p.from.x, p.from.y) && pt(p.to.x, p.to.y) : p.type === "radial" ? pt(p.center.x, p.center.y) && ok(p.radius * k) : true;
  const visit = (n: SvgNode): void => {
    if (n.kind === "group") return n.children.forEach(visit);
    const inside =
      n.contours.every((c) => c.points.every((p) => pt(p.x, p.y) && pt(p.x + p.inX, p.y + p.inY) && pt(p.x + p.outX, p.y + p.outY))) &&
      paintOk(n.fill) &&
      (!n.stroke || (ok(n.stroke.width * k) && paintOk(n.stroke.paint)));
    if (!inside) err(`number: imported "${n.name.slice(0, 40)}" has a coordinate, stroke width or gradient outside ±${lim.maxAbsCoord}`);
  };
  if (!(ok(res.width) && ok(res.height))) err(`number: viewport ${res.width} x ${res.height} is outside ±${lim.maxAbsCoord}`);
  res.nodes.forEach(visit);
}

function shapeOf(el: XmlEl, tag: string, vw: number, vh: number, warn: Err): ElInfo["shape"] {
  if (!SHAPES.has(tag)) return null;
  const anchors = elementContours(el, tag, vw, vh, warn).flatMap((c) => c.points);
  const handles = anchors.flatMap((p) => [{ x: p.x + p.inX, y: p.y + p.inY }, { x: p.x + p.outX, y: p.y + p.outY }]);
  return { count: anchors.length, pts: [...anchors, ...handles] };
}

/** Visits the tree as rendered, re-entering `<use>` targets, and aborts as soon as a budget is exceeded. */
function walkRendered(root: XmlEl, info: Map<XmlEl, ElInfo>, ids: Map<string, XmlEl>, lim: SvgVetLimits, stats: SvgVetStats, err: Err): void {
  const using = new Set<XmlEl>();
  let bytes = 0;
  const visit = (el: XmlEl, depth: number, parent: Matrix): void => {
    if (++stats.elements > lim.maxElements) throw new Abort(`elements: more than ${lim.maxElements}, counting <use> expansion`);
    if (depth > lim.maxDepth) throw new Abort(`depth: nesting deeper than ${lim.maxDepth}, counting <use> expansion`);
    stats.depth = Math.max(stats.depth, depth);
    const { at, tag, m: own, shape, bytes: size } = info.get(el)!;
    if ((bytes += size) > lim.maxExpandedBytes) throw new Abort(`size: more than ${lim.maxExpandedBytes} attribute bytes, counting <use> expansion`);
    const m = own ? mulMatrix(parent, own) : parent;
    if (m !== parent) checkMatrix(m, at, lim, err);
    if (shape) {
      if (++stats.paths > lim.maxPaths) throw new Abort(`paths: more than ${lim.maxPaths}, counting <use> expansion`);
      stats.points += shape.count;
      if (stats.points > lim.maxPoints) throw new Abort(`points: more than ${lim.maxPoints}, counting <use> expansion`);
      const outside = (p: Pt) => !(Math.abs(m[0] * p.x + m[2] * p.y + m[4]) <= lim.maxAbsCoord && Math.abs(m[1] * p.x + m[3] * p.y + m[5]) <= lim.maxAbsCoord);
      if (shape.pts.some(outside)) err(`number: ${at} reaches a point outside ±${lim.maxAbsCoord}`);
    }
    for (const c of el.children) visit(c, depth + 1, m);
    const href = (el.attrs.href ?? el.attrs["xlink:href"] ?? "").trim();
    const ref = tag === "use" && href.startsWith("#") ? ids.get(href.slice(1)) : undefined;
    if (!ref) return;
    if (using.has(ref)) throw new Abort(`use: circular reference through ${info.get(ref)!.at}`);
    using.add(ref);
    visit(ref, depth + 1, m);
    using.delete(ref);
  };
  visit(root, 1, IDENTITY);
}

function checkAttr(name: string, value: string, at: string, lim: SvgVetLimits, err: Err): void {
  const local = lowerLocal(name);
  const where = `${at} ${name}`;
  if (local.startsWith("on")) err(`active: ${at} has event handler ${name}`);
  if (/^\s*javascript:/i.test(value)) err(`active: ${where} is a javascript: URL`);
  else if ((local === "href" || local === "src") && !value.trim().startsWith("#")) err(`external: ${where}="${value.slice(0, 60)}" is not a local #fragment`);
  if (local === "stroke-dasharray") checkDash(value, where, lim, err);
  if ((local === "transform" || local === "gradienttransform") && (value.match(/(?<![a-z])[a-z]+\s*\(/gi)?.length ?? 0) > lim.maxTransformOps) {
    err(`transform: ${where} has more than ${lim.maxTransformOps} operations`);
  }
  checkCss(value, where, lim, err, !NO_NUMBERS.has(local));
}

function checkCss(s: string, where: string, lim: SvgVetLimits, err: Err, numbers: boolean): void {
  if (s.includes("\\")) err(`css: ${where} contains a backslash escape`);
  const banned = CSS_BANNED.exec(s);
  if (banned) err(`external: ${where} uses CSS ${banned[0]}`);
  if (/\)\s*url\(/i.test(stripCssComments(s))) err(`css: ${where} chains url() fallbacks`);
  for (const m of s.matchAll(URL_START)) {
    LOCAL_URL.lastIndex = m.index;
    if (!LOCAL_URL.test(s)) err(`external: ${where} ${s.slice(m.index, m.index + 60)} is not url(#fragment)`);
  }
  for (const m of s.matchAll(DASH_CSS)) checkDash(m[1], where, lim, err);
  if (!numbers) return;
  const t = s.replace(/#[\w-]+|(?<!\d)\.[A-Za-z_][\w-]*/g, "");
  if (/\b(nan|inf|infinity)\b/i.test(t)) err(`number: ${where} contains a non-finite value`);
  for (const m of t.matchAll(NUM_G)) {
    if (!(Math.abs(Number(m[0])) <= lim.maxAbsCoord)) {
      err(`number: ${where} value ${m[0]} is outside ±${lim.maxAbsCoord}`);
      break;
    }
  }
}

function checkDash(value: string, where: string, lim: SvgVetLimits, err: Err): void {
  if ((value.match(NUM_G) ?? []).map(Number).some((n) => n !== 0 && !(Math.abs(n) >= lim.minDash))) err(`number: ${where} has a dash shorter than ${lim.minDash}`);
}

function checkMatrix(m: Matrix, at: string, lim: SvgVetLimits, err: Err): void {
  const scale = Math.max(Math.abs(m[0]), Math.abs(m[1]), Math.abs(m[2]), Math.abs(m[3]));
  const area = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  if (!(scale <= lim.maxScale && area >= 1 / lim.maxScale && Math.abs(m[4]) <= lim.maxAbsCoord && Math.abs(m[5]) <= lim.maxAbsCoord)) {
    err(`transform: ${at} accumulated transform exceeds scale ${lim.maxScale} or offset ±${lim.maxAbsCoord}`);
  }
}
