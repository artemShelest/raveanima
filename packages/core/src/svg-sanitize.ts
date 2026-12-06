import { z } from "zod";
import { localName, parseXml, type XmlEl } from "./svg-import.js";
import { vetSvg } from "./svg-vet.js";

export type ViewBox = [number, number, number, number];

const Size = z.object({ width: z.number().positive(), height: z.number().positive() });

export const Prep = z.object({
  source: Size,
  processed: Size,
  fitted: Size,
  padX: z.number().nonnegative(),
  padY: z.number().nonnegative(),
  alphaFlatten: z.string().nullable(),
});
export type Prep = z.infer<typeof Prep>;

export function identityPrep(width: number, height: number): Prep {
  const size = { width, height };
  return { source: size, processed: size, fitted: size, padX: 0, padY: 0, alphaFlatten: null };
}

export function cropViewBox(vb: ViewBox, prep: Prep): ViewBox {
  const kx = vb[2] / prep.processed.width;
  const ky = vb[3] / prep.processed.height;
  return [vb[0] + prep.padX * kx, vb[1] + prep.padY * ky, prep.fitted.width * kx, prep.fitted.height * ky];
}

const DROP_ELEMENTS = new Set(["metadata", "title", "desc"]);
const ROOT_REPLACED = new Set(["width", "height", "viewBox", "version", "x", "y", "preserveAspectRatio", "xmlns"]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const keepAttr = (k: string) => !k.includes(":") || /^(xlink|xml):/.test(k) || k === "xmlns:xlink";
const keepEl = (el: XmlEl) => !localName(el.tag).includes(":") && !DROP_ELEMENTS.has(localName(el.tag));

function serialize(el: XmlEl, attrs: [string, string][]): string {
  const a = attrs.filter(([k]) => keepAttr(k)).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  const body = (el.text.trim() ? esc(el.text) : "") + el.children.filter(keepEl).map((c) => serialize(c, Object.entries(c.attrs))).join("");
  const tag = localName(el.tag);
  return body ? `<${tag}${a}>${body}</${tag}>` : `<${tag}${a}/>`;
}

function rootViewBox(root: XmlEl): ViewBox {
  const v = (root.attrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  if (v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0) return v as ViewBox;
  const w = Number(root.attrs.width);
  const h = Number(root.attrs.height);
  if (w > 0 && h > 0) return [0, 0, w, h];
  throw new Error("SVG root needs a viewBox or unitless width/height");
}

export function sanitizeSvg(src: string, prep: Prep): { svg: string; viewBox: ViewBox } {
  const vet = vetSvg(src);
  if (!vet.ok) throw new Error(`SVG rejected: ${vet.errors.join("; ")}`);
  const root = parseXml(src, () => {}).children[0];
  const viewBox = cropViewBox(rootViewBox(root), prep);
  const attrs: [string, string][] = [
    ["xmlns", "http://www.w3.org/2000/svg"],
    ...Object.entries(root.attrs).filter(([k]) => !ROOT_REPLACED.has(k)),
    ["viewBox", viewBox.map((n) => +n.toFixed(4)).join(" ")],
    ["width", String(prep.source.width)],
    ["height", String(prep.source.height)],
  ];
  return { svg: `${serialize(root, attrs)}\n`, viewBox };
}

// Not a lazy `<svg\b[\s\S]*?<\/svg>`: that rescans to the end from every unclosed `<svg`, quadratic.
export function extractSvg(text: string): string | null {
  const open = /<svg(?![\p{L}\p{N}_])/u.exec(text);
  if (!open) return null;
  const close = text.indexOf("</svg>", open.index + 4);
  return close < 0 ? null : text.slice(open.index, close + "</svg>".length);
}
