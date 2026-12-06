import { localName, parsePath, parseXml, type XmlEl } from "./svg-import.js";

export interface SvgVetLimits {
  maxBytes: number;
  maxElements: number;
  maxDepth: number;
  maxPaths: number;
  maxPoints: number;
  maxAbsCoord: number;
}

export const SVG_VET_LIMITS: SvgVetLimits = {
  maxBytes: 2 * 1024 * 1024,
  maxElements: 10_000,
  maxDepth: 32,
  maxPaths: 5_000,
  maxPoints: 200_000,
  maxAbsCoord: 1e6,
};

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

const MAX_ERRORS = 20;

const ACTIVE = new Set(["script", "foreignObject", "iframe", "embed", "object", "handler", "listener", "animate", "animateMotion", "animateTransform", "animateColor", "set"]);
const RASTER = new Set(["image", "feImage"]);
const SHAPE_POINTS: Record<string, number> = { rect: 4, circle: 4, ellipse: 4, line: 2 };
const NUMERIC_ATTRS = new Set([
  "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "width", "height", "viewBox", "transform", "stroke-width",
]);
const NUM_G = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const URL_G = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

/** Gate for untrusted SVG text (model or tracer output) before it is rendered or imported. */
export function vetSvg(src: string, limits: Partial<SvgVetLimits> = {}): SvgVetResult {
  const lim = { ...SVG_VET_LIMITS, ...limits };
  const stats: SvgVetStats = { bytes: new TextEncoder().encode(src).length, elements: 0, depth: 0, paths: 0, points: 0 };
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);
  const done = (): SvgVetResult => {
    const shown = errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `... and ${errors.length - MAX_ERRORS} more`] : errors;
    return { ok: errors.length === 0, errors: shown, stats };
  };
  if (stats.bytes > lim.maxBytes) {
    err(`size: ${stats.bytes} bytes exceeds ${lim.maxBytes}`);
    return done();
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(src)) err("dtd: DOCTYPE/ENTITY declarations are not allowed");
  if (/<\?xml-stylesheet/i.test(src)) err("external: <?xml-stylesheet?> is not allowed");

  const doc = parseXml(src, (m) => err(`xml: ${m}`));
  const roots = doc.children;
  if (roots.length !== 1 || localName(roots[0].tag) !== "svg") err(`xml: expected one <svg> root element, found ${roots.map((r) => `<${r.tag}>`).join(", ") || "none"}`);
  if (doc.text.trim()) err("xml: text outside the root element");

  const stack: [XmlEl, number][] = roots.map((r) => [r, 1]);
  while (stack.length) {
    const [el, depth] = stack.pop()!;
    stats.elements++;
    stats.depth = Math.max(stats.depth, depth);
    const tag = el.tag.slice(el.tag.lastIndexOf(":") + 1);
    const at = el.attrs.id ? `<${tag} id="${el.attrs.id.slice(0, 40)}">` : `<${tag}> (element ${stats.elements})`;
    if (ACTIVE.has(tag)) err(`active: ${at} is not allowed`);
    if (RASTER.has(tag)) err(`raster: ${at} embeds a raster image`);
    if (tag === "style") checkCss(el.text, at, err);
    for (const [name, value] of Object.entries(el.attrs)) checkAttr(name, value, at, lim, err);
    if (tag === "path") {
      stats.paths++;
      for (const c of parsePath(el.attrs.d ?? "", (m) => err(`path: ${at}: ${m}`))) stats.points += c.points.length;
    } else if (tag === "polyline" || tag === "polygon") {
      stats.paths++;
      stats.points += Math.floor(((el.attrs.points ?? "").match(NUM_G)?.length ?? 0) / 2);
    } else if (tag in SHAPE_POINTS) {
      stats.paths++;
      stats.points += SHAPE_POINTS[tag];
    }
    for (let i = el.children.length - 1; i >= 0; i--) stack.push([el.children[i], depth + 1]);
  }

  if (stats.elements > lim.maxElements) err(`elements: ${stats.elements} exceeds ${lim.maxElements}`);
  if (stats.depth > lim.maxDepth) err(`depth: nesting ${stats.depth} exceeds ${lim.maxDepth}`);
  if (stats.paths > lim.maxPaths) err(`paths: ${stats.paths} exceeds ${lim.maxPaths}`);
  if (stats.points > lim.maxPoints) err(`points: ${stats.points} exceeds ${lim.maxPoints}`);
  return done();
}

function checkAttr(name: string, value: string, at: string, lim: SvgVetLimits, err: (m: string) => void): void {
  const local = name.slice(name.lastIndexOf(":") + 1);
  if (/^on/i.test(local)) err(`active: ${at} has event handler ${name}`);
  if (/^\s*javascript:/i.test(value)) err(`active: ${at} ${name} is a javascript: URL`);
  else if ((local === "href" || local === "src") && !value.trim().startsWith("#")) err(`external: ${at} ${name}="${value.slice(0, 60)}" is not a local #fragment`);
  if (name === "style") checkCss(value, at, err);
  else checkUrls(value, at, err);
  if (!NUMERIC_ATTRS.has(name)) return;
  if (/nan|inf/i.test(value)) err(`number: ${at} ${name} contains a non-finite value`);
  for (const m of value.match(NUM_G) ?? []) {
    const v = Number(m);
    if (!Number.isFinite(v) || Math.abs(v) > lim.maxAbsCoord) {
      err(`number: ${at} ${name} value ${m} is outside ±${lim.maxAbsCoord}`);
      break;
    }
  }
}

function checkCss(css: string, at: string, err: (m: string) => void): void {
  if (/@import/i.test(css)) err(`external: ${at} uses CSS @import`);
  checkUrls(css, at, err);
}

function checkUrls(s: string, at: string, err: (m: string) => void): void {
  for (const m of s.matchAll(URL_G)) if (!m[2].trim().startsWith("#")) err(`external: ${at} url(${m[2].slice(0, 60)}) is not a local #fragment`);
}
