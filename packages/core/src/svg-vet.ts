import { mulMatrix, parsePath, parseTransform, parseXml, type Matrix, type XmlEl } from "./svg-import.js";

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

export interface SvgVetStats {
  bytes: number;
  elements: number;
  /** Elements after expanding every `<use>`. */
  expanded: number;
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
const SHAPE_POINTS: Record<string, number> = { rect: 4, circle: 4, ellipse: 4, line: 2 };
const NO_NUMBERS = new Set(["id", "class"]);
const NUM_G = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const URL_START = /url\(/gi;
const LOCAL_URL = /url\(\s*(['"]?)#[^'"()\\\s]*\1\s*\)/iy;
const CSS_BANNED = /@import|@font-face|@namespace|image-set\(/i;
const DASH_CSS = /stroke-dasharray\s*:\s*([^;}]*)/gi;

class Abort extends Error {}

const lowerLocal = (name: string) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();

/** Gate for untrusted SVG text (model or tracer output) before it is rendered or imported. */
export function vetSvg(src: string, limits: Partial<SvgVetLimits> = {}): SvgVetResult {
  const lim = { ...SVG_VET_LIMITS, ...limits };
  const stats: SvgVetStats = { bytes: new TextEncoder().encode(src).length, elements: 0, expanded: 0, depth: 0, paths: 0, points: 0 };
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

  const ids = new Map<string, XmlEl>();
  const stack = roots.map((el) => ({ el, depth: 1, ns: {} as Record<string, string>, m: IDENTITY }));
  while (stack.length) {
    const { el, depth, ns: parentNs, m: parentM } = stack.pop()!;
    stats.elements++;
    stats.depth = Math.max(stats.depth, depth);
    const tag = lowerLocal(el.tag);
    const at = el.attrs.id ? `<${el.tag} id="${el.attrs.id.slice(0, 40)}">` : `<${el.tag}> (element ${stats.elements})`;
    const decl = Object.entries(el.attrs).filter(([k]) => k.startsWith("xmlns:"));
    const ns = decl.length ? { ...parentNs, ...Object.fromEntries(decl.map(([k, v]) => [k.slice(6), v])) } : parentNs;
    const prefix = el.tag.includes(":") ? el.tag.slice(0, el.tag.indexOf(":")) : "";
    if (prefix && prefix !== "svg" && SVG_NS.has(ns[prefix] ?? "")) err(`namespace: ${at} binds prefix "${prefix}" to the SVG/XHTML namespace`);
    if (el.text.trim() && el.children.length) err(`xml: ${at} mixes text and element content`);
    if (el.attrs.id && !ids.has(el.attrs.id)) ids.set(el.attrs.id, el);
    if (ACTIVE.has(tag)) err(`active: ${at} is not allowed`);
    if (RASTER.has(tag)) err(`raster: ${at} embeds a raster image`);
    if (tag === "style") checkCss(el.text, at, lim, err, true);
    for (const [name, value] of Object.entries(el.attrs)) checkAttr(name, value, at, lim, err);
    let m = parentM;
    if (el.attrs.transform) {
      m = mulMatrix(parentM, parseTransform(el.attrs.transform, (t) => err(`transform: ${at}: ${t}`)));
      checkMatrix(m, at, lim, err);
    }
    if (tag === "path") {
      stats.paths++;
      const pts = parsePath(el.attrs.d ?? "", (t) => err(`path: ${at}: ${t}`)).flatMap((c) => c.points);
      stats.points += pts.length;
      if (pts.some((p) => !(Math.abs(p.x) <= lim.maxAbsCoord && Math.abs(p.y) <= lim.maxAbsCoord))) err(`number: ${at} d reaches a point outside ±${lim.maxAbsCoord}`);
    } else if (tag === "polyline" || tag === "polygon") {
      stats.paths++;
      stats.points += Math.floor(((el.attrs.points ?? "").match(NUM_G)?.length ?? 0) / 2);
    } else if (tag in SHAPE_POINTS) {
      stats.paths++;
      stats.points += SHAPE_POINTS[tag];
    }
    for (let i = el.children.length - 1; i >= 0; i--) stack.push({ el: el.children[i], depth: depth + 1, ns, m });
  }

  if (stats.elements > lim.maxElements) err(`elements: ${stats.elements} exceeds ${lim.maxElements}`);
  if (stats.depth > lim.maxDepth) err(`depth: nesting ${stats.depth} exceeds ${lim.maxDepth}`);
  if (stats.paths > lim.maxPaths) err(`paths: ${stats.paths} exceeds ${lim.maxPaths}`);
  if (stats.points > lim.maxPoints) err(`points: ${stats.points} exceeds ${lim.maxPoints}`);
  stats.expanded = stats.elements;
  if (roots.length === 1 && stats.elements <= lim.maxElements && stats.depth <= lim.maxDepth) {
    try {
      stats.expanded = expandedSize(roots[0], ids, lim);
      if (stats.expanded > lim.maxElements) err(`elements: <use> expands the document past ${lim.maxElements} elements`);
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
      err(e.message);
    }
  }
  return done();
}

function expandedSize(root: XmlEl, ids: Map<string, XmlEl>, lim: SvgVetLimits): number {
  const memo = new Map<XmlEl, { size: number; height: number }>();
  const active = new Set<XmlEl>();
  const visit = (el: XmlEl, depth: number): { size: number; height: number } => {
    const known = memo.get(el);
    if (depth + (known?.height ?? 0) > lim.maxDepth) throw new Abort(`depth: nesting through <use> exceeds ${lim.maxDepth}`);
    if (known) return known;
    if (active.has(el)) throw new Abort(`use: circular reference through <${el.tag}${el.attrs.id ? ` id="${el.attrs.id.slice(0, 40)}"` : ""}>`);
    active.add(el);
    const kids = [...el.children];
    const href = (el.attrs.href ?? el.attrs["xlink:href"] ?? "").trim();
    const ref = lowerLocal(el.tag) === "use" && href.startsWith("#") ? ids.get(href.slice(1)) : undefined;
    if (ref) kids.push(ref);
    let size = 1;
    let height = 0;
    for (const c of kids) {
      const r = visit(c, depth + 1);
      size = Math.min(size + r.size, lim.maxElements + 1);
      height = Math.max(height, r.height + 1);
    }
    active.delete(el);
    const res = { size, height };
    memo.set(el, res);
    return res;
  };
  return visit(root, 1).size;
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
