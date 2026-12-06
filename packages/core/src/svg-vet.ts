import { mulMatrix, parseLength, parsePath, parseTransform, parseXml, type Matrix, type XmlEl } from "./svg-import.js";

export interface SvgVetLimits {
  maxBytes: number;
  maxElements: number;
  maxDepth: number;
  maxPaths: number;
  maxPoints: number;
  maxAbsCoord: number;
  maxScale: number;
  minDash: number;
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
const NUM_G = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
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
  if (errors.size) return done();

  const doc = parseXml(src, (m) => err(`xml: ${m}`));
  const roots = doc.children;
  if (roots.length !== 1 || lowerLocal(roots[0].tag) !== "svg") err(`xml: expected one <svg> root element, found ${roots.map((r) => `<${r.tag}>`).join(", ") || "none"}`);
  if (doc.text.trim()) err("xml: text outside the root element");

  const ref = rootExtent(roots[0]);
  const len = (s: string | undefined) => parseLength(s, ref) ?? 0;
  const ids = new Map<string, XmlEl>();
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
    if (tag === "style") checkCss(el.text, at, lim, err, true);
    for (const [name, value] of Object.entries(el.attrs)) checkAttr(name, value, at, lim, err);
    let m = el.attrs.transform ? parseTransform(el.attrs.transform, (t) => err(`transform: ${at}: ${t}`)) : null;
    if (tag === "use") m = mulMatrix(m ?? IDENTITY, [1, 0, 0, 1, len(el.attrs.x), len(el.attrs.y)]);
    info.set(el, { at, tag, m, shape: shapeOf(el, tag, len, (t) => err(`path: ${at}: ${t}`)) });
    for (let i = el.children.length - 1; i >= 0; i--) stack.push({ el: el.children[i], ns });
  }

  try {
    for (const r of roots) walkRendered(r, info, ids, lim, stats, err);
  } catch (e) {
    if (!(e instanceof Abort)) throw e;
    err(e.message);
  }
  return done();
}

function rootExtent(root: XmlEl | undefined): number {
  const vb = (root?.attrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite)) return Math.max(Math.abs(vb[2]), Math.abs(vb[3]));
  return Math.max(parseLength(root?.attrs.width, 0) ?? 0, parseLength(root?.attrs.height, 0) ?? 0) || 300;
}

function shapeOf(el: XmlEl, tag: string, num: (s: string | undefined) => number, warn: Err): ElInfo["shape"] {
  const a = el.attrs;
  switch (tag) {
    case "path": {
      const anchors = parsePath(a.d ?? "", warn).flatMap((c) => c.points);
      const handles = anchors.flatMap((p) => [{ x: p.x + p.inX, y: p.y + p.inY }, { x: p.x + p.outX, y: p.y + p.outY }]);
      return { count: anchors.length, pts: [...anchors, ...handles] };
    }
    case "polyline":
    case "polygon": {
      const v = (a.points ?? "").match(NUM_G)?.map(Number) ?? [];
      return { count: 0, pts: Array.from({ length: v.length >> 1 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] })) };
    }
    case "rect":
      return { count: 4, pts: [{ x: num(a.x), y: num(a.y) }, { x: num(a.x) + num(a.width), y: num(a.y) + num(a.height) }] };
    case "circle":
    case "ellipse": {
      const rx = num(a.rx ?? a.r);
      const ry = num(a.ry ?? a.r);
      return { count: 4, pts: [{ x: num(a.cx) - rx, y: num(a.cy) - ry }, { x: num(a.cx) + rx, y: num(a.cy) + ry }] };
    }
    case "line":
      return { count: 2, pts: [{ x: num(a.x1), y: num(a.y1) }, { x: num(a.x2), y: num(a.y2) }] };
  }
  return null;
}

/** Visits the tree as rendered, re-entering `<use>` targets, and aborts as soon as a budget is exceeded. */
function walkRendered(root: XmlEl, info: Map<XmlEl, ElInfo>, ids: Map<string, XmlEl>, lim: SvgVetLimits, stats: SvgVetStats, err: Err): void {
  const using = new Set<XmlEl>();
  const visit = (el: XmlEl, depth: number, parent: Matrix): void => {
    if (++stats.elements > lim.maxElements) throw new Abort(`elements: more than ${lim.maxElements}, counting <use> expansion`);
    if (depth > lim.maxDepth) throw new Abort(`depth: nesting deeper than ${lim.maxDepth}, counting <use> expansion`);
    stats.depth = Math.max(stats.depth, depth);
    const { at, tag, m: own, shape } = info.get(el)!;
    const m = own ? mulMatrix(parent, own) : parent;
    if (m !== parent) checkMatrix(m, at, lim, err);
    if (shape) {
      if (++stats.paths > lim.maxPaths) throw new Abort(`paths: more than ${lim.maxPaths}, counting <use> expansion`);
      stats.points += shape.count || shape.pts.length;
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
  checkCss(value, where, lim, err, !NO_NUMBERS.has(local));
}

function checkCss(s: string, where: string, lim: SvgVetLimits, err: Err, numbers: boolean): void {
  if (s.includes("\\")) err(`css: ${where} contains a backslash escape`);
  const banned = CSS_BANNED.exec(s);
  if (banned) err(`external: ${where} uses CSS ${banned[0]}`);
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
