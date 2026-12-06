import { createCanvas } from "@napi-rs/canvas";
import { clone, evaluateFrame, nodeBounds, renderDocument, walkNodes, type AnimaDocument, type AnimaNode, type Ctx2D, type Paint } from "@raveanima/core";

const SHAPES = new Set(["path", "rect", "ellipse", "polygon", "star"]);
const CODE_BACKGROUND = "#ffffff";
const LABEL_FONT = "bold 15px sans-serif";
const LABEL_H = 20;
const LABEL_FITS_DIST = 12;
const GRID_STEP = 100;

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  png: () => Buffer;
}

export interface LeafInfo {
  label: number;
  id: string;
  name: string;
  type: string;
  parent: string | null;
  order: number;
  bounds: [number, number, number, number];
  fill: string;
  stroke: string | null;
  contours: number;
  visiblePx: number;
}

export interface GroupInfo {
  id: string;
  name: string;
  parent: string | null;
  labels: number[];
}

export interface RecognitionSheet {
  leaves: LeafInfo[];
  groups: GroupInfo[];
  normal: Raster;
  numbered: Raster;
}

// Synchronous so it can run inside Editor.atomic; documents here have no images to decode.
export function rasterize(doc: AnimaDocument, time = 0): Raster {
  const canvas = createCanvas(doc.width, doc.height);
  renderDocument(canvas.getContext("2d") as unknown as Ctx2D, evaluateFrame(doc, time), { layer: createCanvas });
  const data = canvas.getContext("2d").getImageData(0, 0, doc.width, doc.height).data;
  return { width: doc.width, height: doc.height, data, png: () => canvas.toBuffer("image/png") };
}

export interface PixelDiff {
  differing: number;
  maxChannel: number;
}

export function pixelDiff(a: Raster, b: Raster, threshold: number, outside?: (x: number, y: number) => boolean): PixelDiff {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`raster sizes differ: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  let differing = 0;
  let maxChannel = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const p = i / 4;
    if (outside && !outside(p % a.width, Math.floor(p / a.width))) continue;
    const d = Math.max(Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!));
    maxChannel = Math.max(maxChannel, d);
    if (d > threshold) differing++;
  }
  return { differing, maxChannel };
}

export function leafOrder(doc: AnimaDocument): string[] {
  const out: string[] = [];
  walkNodes(doc, (n) => SHAPES.has(n.type) && out.push(n.id));
  return out;
}

function coverage(doc: AnimaDocument, id: string, leaves: string[]): Uint8Array {
  const solo = clone(doc);
  for (const other of leaves) if (other !== id) solo.nodes[other]!.visible = false;
  const canvas = createCanvas(doc.width, doc.height);
  renderDocument(canvas.getContext("2d") as unknown as Ctx2D, evaluateFrame(solo, 0), { layer: createCanvas, background: false });
  const rgba = canvas.getContext("2d").getImageData(0, 0, doc.width, doc.height).data;
  const mask = new Uint8Array(doc.width * doc.height);
  for (let p = 0; p < mask.length; p++) mask[p] = rgba[p * 4 + 3]! > 0 ? 1 : 0;
  return mask;
}

function animated(doc: AnimaDocument, id: string): boolean {
  const tracked = new Set(doc.animations.flatMap((a) => a.tracks.map((t) => t.nodeId)));
  for (let n: string | null = id; n; n = doc.nodes[n]?.parent ?? null) if (tracked.has(n)) return true;
  return false;
}

// Pairs of leaves whose painted pixels (antialiasing included) intersect: only their front/back relation is
// visible, so only it must survive a regrouping. Keys are "a b" with a drawn before b. The rest pose says nothing
// about a shape that moves, so an animated one (own or ancestor tracks) pairs with every other shape.
export function overlappingPairs(doc: AnimaDocument): Set<string> {
  const leaves = leafOrder(doc);
  const moving = leaves.map((id) => animated(doc, id));
  const masks = leaves.map((id, i) => (moving[i] ? new Uint8Array(0) : coverage(doc, id, leaves)));
  const pairs = new Set<string>();
  leaves.forEach((a, i) =>
    leaves.slice(i + 1).forEach((b, k) => {
      if (moving[i] || moving[i + 1 + k]) return void pairs.add(`${a} ${b}`);
      const ma = masks[i]!;
      const mb = masks[i + 1 + k]!;
      for (let p = 0; p < ma.length; p++)
        if (ma[p] && mb[p]) {
          pairs.add(`${a} ${b}`);
          break;
        }
    }),
  );
  return pairs;
}

const paintText = (p: Paint): string => (p.type === "none" ? "none" : p.type === "solid" ? p.color : p.type);

function codeColor(i: number): string {
  const hue = (i * 137.508) % 360;
  const light = [52, 70, 40][i % 3]!;
  const c = ((1 - Math.abs((2 * light) / 100 - 1)) * 75) / 100;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light / 100 - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

function codedDocument(doc: AnimaDocument, leaves: string[], colors: string[]): AnimaDocument {
  const out = clone(doc);
  out.background = CODE_BACKGROUND;
  delete out.style;
  for (const n of Object.values(out.nodes) as AnimaNode[]) Object.assign(n, { opacity: 1, blur: 0, shadow: null });
  leaves.forEach((id, i) => {
    const n = out.nodes[id]!;
    const paint = { type: "solid", color: colors[i]! } as const;
    if (n.fill.type !== "none") n.fill = paint;
    if (n.stroke) n.stroke = { ...n.stroke, paint };
  });
  return out;
}

function anchors(raster: Raster, colors: string[]): { at: { x: number; y: number; dist: number }[]; visible: number[] } {
  const { width: w, height: h, data } = raster;
  const index = new Map(colors.map((c, i) => [parseInt(c.slice(1), 16), i]));
  const label = new Int32Array(w * h);
  for (let p = 0; p < w * h; p++) label[p] = index.get((data[p * 4]! << 16) | (data[p * 4 + 1]! << 8) | data[p * 4 + 2]!) ?? -1;
  const dist = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = label[p]!;
      const edge = l < 0 || x === 0 || y === 0 || x === w - 1 || y === h - 1 || label[p - 1] !== l || label[p + 1] !== l || label[p - w] !== l || label[p + w] !== l;
      dist[p] = edge ? 0 : 1e9;
    }
  const relax = (p: number, q: number, d: number) => {
    if (dist[q]! + d < dist[p]!) dist[p] = dist[q]! + d;
  };
  for (let y = 1; y < h; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      relax(p, p - 1, 1), relax(p, p - w, 1), relax(p, p - w - 1, 1.4), relax(p, p - w + 1, 1.4);
    }
  for (let y = h - 2; y >= 0; y--)
    for (let x = w - 2; x > 0; x--) {
      const p = y * w + x;
      relax(p, p + 1, 1), relax(p, p + w, 1), relax(p, p + w + 1, 1.4), relax(p, p + w - 1, 1.4);
    }
  const at = colors.map(() => ({ x: -1, y: -1, dist: -1 }));
  const visible = colors.map(() => 0);
  for (let p = 0; p < w * h; p++) {
    const l = label[p]!;
    if (l < 0) continue;
    visible[l]!++;
    if (dist[p]! > at[l]!.dist) at[l] = { x: p % w, y: Math.floor(p / w), dist: dist[p]! };
  }
  return { at, visible };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function drawGrid(ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>, w: number, h: number): void {
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.font = "11px sans-serif";
  ctx.lineWidth = 1;
  for (let x = GRID_STEP; x < w; x += GRID_STEP) (ctx.beginPath(), ctx.moveTo(x + 0.5, 0), ctx.lineTo(x + 0.5, h), ctx.stroke(), ctx.fillText(String(x), x + 2, 11));
  for (let y = GRID_STEP; y < h; y += GRID_STEP) (ctx.beginPath(), ctx.moveTo(0, y + 0.5), ctx.lineTo(w, y + 0.5), ctx.stroke(), ctx.fillText(String(y), 2, y - 2));
}

function numberedPng(coded: Raster, doc: AnimaDocument, leaves: string[], at: { x: number; y: number; dist: number }[]): Raster {
  const canvas = createCanvas(coded.width, coded.height);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(coded.width, coded.height);
  img.data.set(coded.data);
  ctx.putImageData(img, 0, 0);
  drawGrid(ctx, coded.width, coded.height);
  ctx.font = LABEL_FONT;
  const placed: Box[] = [];
  const order = leaves.map((_, i) => i).sort((a, b) => at[a]!.dist - at[b]!.dist);
  for (const i of order) {
    const text = String(i + 1);
    const w = ctx.measureText(text).width + 8;
    let anchor = at[i]!;
    if (anchor.dist < 0) {
      const b = nodeBounds(doc, leaves[i]!);
      anchor = { x: b ? b.x + b.width / 2 : 0, y: b ? b.y + b.height / 2 : 0, dist: 0 };
    }
    const centred = { x: anchor.x - w / 2, y: anchor.y - LABEL_H / 2, w, h: LABEL_H };
    const ring = [28, 44, 64].flatMap((r) => Array.from({ length: 8 }, (_, k) => ({ x: anchor.x + r * Math.cos((k * Math.PI) / 4) - w / 2, y: anchor.y + r * Math.sin((k * Math.PI) / 4) - LABEL_H / 2, w, h: LABEL_H })));
    const inside = (b: Box) => b.x >= 0 && b.y >= 0 && b.x + b.w <= coded.width && b.y + b.h <= coded.height;
    const candidates = anchor.dist >= LABEL_FITS_DIST ? [centred, ...ring] : ring;
    const box = candidates.find((b) => inside(b) && !placed.some((p) => overlaps(p, b))) ?? centred;
    placed.push(box);
    if (box !== centred) {
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(box.x + box.w / 2, box.y + box.h / 2);
      ctx.stroke();
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(10,10,11,0.85)";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, box.x + 4, box.y + 15);
  }
  const data = ctx.getImageData(0, 0, coded.width, coded.height).data;
  return { width: coded.width, height: coded.height, data, png: () => canvas.toBuffer("image/png") };
}

export function recognitionSheet(doc: AnimaDocument): RecognitionSheet {
  const leaves = leafOrder(doc);
  const colors = leaves.map((_, i) => codeColor(i));
  const coded = rasterize(codedDocument(doc, leaves, colors));
  const { at, visible } = anchors(coded, colors);
  const labelOf = new Map(leaves.map((id, i) => [id, i + 1]));
  const info: LeafInfo[] = leaves.map((id, i) => {
    const n = doc.nodes[id]!;
    const b = nodeBounds(doc, id);
    return {
      label: i + 1,
      id,
      name: n.name,
      type: n.type,
      parent: n.parent,
      order: i,
      bounds: b ? ([b.x, b.y, b.width, b.height].map(Math.round) as LeafInfo["bounds"]) : [0, 0, 0, 0],
      fill: paintText(n.fill),
      stroke: n.stroke && n.stroke.paint.type !== "none" ? `${paintText(n.stroke.paint)} ${n.stroke.width}` : null,
      contours: n.type === "path" ? 1 + n.subpaths.length : 1,
      visiblePx: visible[i]!,
    };
  });
  const groups: GroupInfo[] = [];
  walkNodes(doc, (n) => {
    if (n.type !== "group") return;
    const labels: number[] = [];
    const visit = (id: string) => {
      const c = doc.nodes[id]!;
      if (c.type === "group") c.children.forEach(visit);
      else if (labelOf.has(id)) labels.push(labelOf.get(id)!);
    };
    visit(n.id);
    groups.push({ id: n.id, name: n.name, parent: n.parent, labels });
  });
  return { leaves: info, groups, normal: rasterize(doc), numbered: numberedPng(coded, doc, leaves, at) };
}
