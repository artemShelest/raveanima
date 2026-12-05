import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { apply, createDocument, createEditor, evaluateFrame, exportSvg, imageFilter, INK_LINE, renderDocument, worldMatrix, type AnimaDocument, type Ctx2D, type RenderOptions, type Tone } from "@raveanima/core";
import { renderPng } from "../src/render.js";

const FPS = 30;
const T = 3 / FPS;

function scene(style: AnimaDocument["style"]): AnimaDocument {
  const ed = createEditor(createDocument({ width: 240, height: 160, background: "#f3ead8", fps: FPS }));
  const add = (type: string, props: object) => ed.execute<{ id: string }>("node.add", { type, props }).id;
  const box = add("rect", { width: 60, height: 40, fill: "#e8a24a", transform: { x: 40, y: 50 } });
  add("ellipse", { width: 70, height: 50, transform: { x: 110, y: 110 }, fill: { type: "linear", from: { x: -35, y: 0 }, to: { x: 35, y: 0 }, stops: [{ offset: 0, color: "#9ccb7a" }, { offset: 1, color: "#33261a80" }] } });
  add("star", { radius: 30, innerRadius: 14, fill: "#c97b6a", stroke: { paint: "#8a6a3f", width: 6 }, transform: { x: 190, y: 120 } });
  add("path", { closed: false, points: [{ x: 10, y: 140 }, { x: 70, y: 100 }], stroke: { paint: "#7a4a2a", width: 4 } });
  add("ellipse", { width: 30, height: 20, fill: "#33261a", transform: { x: 120, y: 30 } });
  add("path", { closed: false, opacity: 0.5, points: [{ x: 150, y: 20 }, { x: 230, y: 60 }], stroke: { paint: "#e8a24a", width: 14 } });
  const cam = ed.execute<{ id: string }>("camera.setup").id;
  ed.execute("anim.new", { duration: 1, loop: "none" });
  ed.execute("keyframe.set", { nodeId: box, prop: "transform.x", time: 0, value: 40 });
  ed.execute("keyframe.set", { nodeId: box, prop: "transform.x", time: 1, value: 220, ease: "linear" });
  ed.execute("keyframe.set", { nodeId: cam, prop: "transform.scaleX", time: 0, value: 1 });
  ed.execute("keyframe.set", { nodeId: cam, prop: "transform.scaleX", time: 1, value: 1.5, ease: "linear" });
  return { ...ed.doc, style };
}

function swatch(): Canvas {
  const c = createCanvas(8, 8);
  const g = c.getContext("2d");
  ["#3080c0", "#e8a24a", "#9ccb7a", "#33261a"].forEach((color, i) => {
    g.fillStyle = color;
    g.fillRect(0, i * 2, 8, 2);
  });
  return c;
}

async function pixels(src: Buffer | string | Canvas): Promise<Uint8ClampedArray> {
  const img = typeof src === "object" && "getContext" in src ? src : await loadImage(typeof src === "string" ? Buffer.from(src) : src);
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  return c.getContext("2d").getImageData(0, 0, img.width, img.height).data;
}

/** Fraction of pixels where some channel differs by more than 40 of 255 (edge anti-aliasing stays under it). */
function changed(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  expect(a.length).toBe(b.length);
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2, 3].some((k) => Math.abs(a[i + k]! - b[i + k]!) > 40)) n++;
  return n / (a.length / 4);
}

describe("style fidelity", () => {
  // Skia's SVG module (the rasteriser here) does not draw <image>, so images are checked through the tone filter alone.
  it.each<[Tone, number]>([
    ["color", 0],
    ["mono", 0],
    ["ink", 0],
    ["color", 3],
    ["mono", 3],
    ["ink", 3],
  ])("PNG and rasterised SVG agree in %s with boil %i on twos, and differ from the smooth colour frame", async (tone, boil) => {
    const doc = scene({ cadence: 2, tone, boil });
    const png = await pixels(await renderPng(doc, { time: T }));
    const svg = exportSvg(doc, T);
    expect(changed(png, await pixels(svg))).toBeLessThan(0.002);
    expect(changed(png, await pixels(await renderPng(scene(undefined), { time: T })))).toBeGreaterThan(0.005);

    const filter = svg.match(/<filter id="anima-tone".*?<\/filter>/)?.[0] ?? "";
    const css = imageFilter(tone);
    expect(!!filter).toBe(!!css);
    const canvas = createCanvas(8, 8);
    const ctx = canvas.getContext("2d");
    if (css) ctx.filter = css;
    ctx.drawImage(swatch(), 0, 0);
    const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><defs>${filter}</defs><g${filter ? ' filter="url(#anima-tone)"' : ""}>${["#3080c0", "#e8a24a", "#9ccb7a", "#33261a"].map((c, i) => `<rect y="${i * 2}" width="8" height="2" fill="${c}"/>`).join("")}</g></svg>`;
    expect(changed(await pixels(canvas), await pixels(tile))).toBe(0);
  });

  it.each<[string, number]>([
    ["full-bleed", 0],
    ["1 unit oversize", 1],
  ])("boil leaves no background at the artboard edges around a %s rect, though the rect's boiled outline moves", async (_, bleed) => {
    const ed = createEditor(createDocument({ width: 240, height: 160, background: "#ffffff" }));
    ed.execute("node.add", { type: "rect", props: { width: 240 + 2 * bleed, height: 160 + 2 * bleed, fill: "#3080c0", transform: { x: 120, y: 80 } } });
    ed.execute("style.set", { boil: 4, seed: 5 });
    const img = await pixels(await renderPng(ed.doc));
    const edge = [...Array(240).keys()].flatMap((x) => [[x, 0], [x, 159]]).concat([...Array(160).keys()].flatMap((y) => [[0, y], [239, y]]));
    expect(edge.filter(([x, y]) => img[(y! * 240 + x!) * 4]! > 0x30 + 8)).toEqual([]);
    expect(exportSvg(ed.doc)).not.toContain(exportSvg({ ...ed.doc, style: undefined }).match(/ d="[^"]+"/)![0]);
  });

  it("ink draws the translucent band as a white centre in a black outline, in PNG and SVG", async () => {
    const doc = scene({ cadence: 2, tone: "ink" });
    const band = Object.values(doc.nodes).find((n) => n.stroke?.width === 14)!;
    const m = worldMatrix(evaluateFrame(doc, T), band.id);
    const [a, b] = band.type === "path" ? band.points : [];
    const at = (across: number) => apply(m, (a!.x + b!.x) / 2 - 0.447 * across, (a!.y + b!.y) / 2 + 0.894 * across);
    for (const img of [await pixels(await renderPng(doc, { time: T })), await pixels(exportSvg(doc, T))]) {
      const red = (across: number) => img[(Math.round(at(across).y) * 240 + Math.round(at(across).x)) * 4]!;
      expect(red(0)).toBeGreaterThanOrEqual(250);
      expect(Math.abs(red(7 + INK_LINE / 2) - 128)).toBeLessThan(24);
    }
  });

  // SVG blurs in linearRGB with stdDeviation blur/2, canvas in sRGB with blur px: blurred ink differs in amount, not in place.
  it.each([
    [0, 1],
    [0, 0.6],
    [4, 0.6],
  ])("a band blurred by %i at opacity %d sits in the same place in PNG and rasterised SVG, with the same ink when unblurred", async (blur, opacity) => {
    const ed = createEditor(createDocument({ width: 200, height: 120, background: "#ffffff" }));
    ed.execute("node.add", { type: "rect", props: { width: 80, height: 50, fill: { type: "none" }, opacity, blur, stroke: { paint: "#e8a24a", width: 16 }, transform: { x: 100, y: 60, rotation: 10 } } });
    ed.execute("style.set", { tone: "ink" });
    const ink = (img: Uint8ClampedArray) => {
      let sum = 0, x = 0, y = 0;
      for (let i = 0; i < img.length; i += 4) {
        const v = 255 - img[i]!;
        sum += v;
        x += v * ((i / 4) % 200);
        y += v * Math.floor(i / 4 / 200);
      }
      return { sum, x: x / sum, y: y / sum };
    };
    const png = ink(await pixels(await renderPng(ed.doc)));
    const svg = ink(await pixels(exportSvg(ed.doc)));
    expect(png.sum).toBeGreaterThan(0);
    expect(Math.hypot(png.x - svg.x, png.y - svg.y)).toBeLessThan(0.25);
    if (!blur) expect(Math.abs(png.sum / svg.sum - 1)).toBeLessThan(0.005);
  });
});

type Edge = "left" | "right" | "top" | "bottom";
interface Band {
  edge: Edge;
  /** Doc units of the band inside the viewport; negative, its gap outside. */
  inside: number;
  blur: number;
  opacity?: number;
  stroke?: string;
  rotation?: number;
  size?: number;
  /** Blur of a group the band is put in. */
  parentBlur?: number;
}
interface View {
  zoom?: number;
  pan?: number;
}
type Image = { data: Uint8ClampedArray; w: number; h: number };

const W = 200;
const H = 120;
const WIDTH = 20;

function bandScene(bands: Band[]): AnimaDocument {
  const ed = createEditor(createDocument({ width: W, height: H, background: "#ffffff" }));
  for (const { edge, inside, blur, opacity = 1, stroke = "#e8a24a", rotation = 0, size = 1, parentBlur = 0 } of bands) {
    const vertical = edge === "left" || edge === "right";
    const r = (rotation * Math.PI) / 180;
    const d = inside - size * (30 * Math.abs(Math.sin(r)) + (WIDTH / 2 + INK_LINE) * Math.cos(r));
    const across = { left: d, right: W - d, top: d, bottom: H - d }[edge];
    const points = vertical ? [{ x: 0, y: -30 }, { x: 0, y: 30 }] : [{ x: -30, y: 0 }, { x: 30, y: 0 }];
    const at = vertical ? { x: across, y: H / 2 } : { x: W / 2, y: across };
    const id = ed.execute<{ id: string }>("node.add", { type: "path", props: { closed: false, points, blur, opacity, stroke: { paint: stroke, width: WIDTH, cap: "butt" }, transform: { ...at, rotation, scaleX: size, scaleY: size } } }).id;
    if (parentBlur) ed.execute("node.update", { id: ed.execute<{ id: string }>("node.group", { ids: [id] }).id, props: { blur: parentBlur } });
  }
  ed.execute("style.set", { tone: "ink" });
  return ed.doc;
}

function draw(doc: AnimaDocument, { zoom = 1, pan = 0 }: View, margin = 0, layer: RenderOptions["layer"] = createCanvas): Image {
  const w = Math.round(W * zoom) + 2 * margin;
  const h = Math.round(H * zoom) + 2 * margin;
  const canvas = createCanvas(w, h);
  renderDocument(canvas.getContext("2d") as unknown as Ctx2D, doc, { scale: zoom, offsetX: pan + margin, offsetY: pan + margin, layer });
  return { data: canvas.getContext("2d").getImageData(0, 0, w, h).data, w, h };
}

/** Largest channel difference between the direct render and the same viewport cropped from one with a wide margin. */
function cropError(doc: AnimaDocument, view: View): number {
  const M = 96;
  const a = draw(doc, view);
  const b = draw(doc, view, M);
  let max = 0;
  for (let y = 0; y < a.h; y++)
    for (let x = 0; x < a.w; x++)
      for (let k = 0; k < 4; k++) max = Math.max(max, Math.abs(a.data[(y * a.w + x) * 4 + k]! - b.data[((y + M) * b.w + x + M) * 4 + k]!));
  return max;
}

/** Darkest 255 - red along the viewport's outermost pixels on that edge. */
function edgeInk(img: Image, edge: Edge): number {
  const n = edge === "left" || edge === "right" ? img.h : img.w;
  let ink = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = { left: [0, i], right: [img.w - 1, i], top: [i, 0], bottom: [i, img.h - 1] }[edge];
    ink = Math.max(ink, 255 - img.data[(y! * img.w + x!) * 4]!);
  }
  return ink;
}

describe("ink band layer at the viewport edge", () => {
  it.each<[string, Band, View]>([
    ["left, partly in, blurred", { edge: "left", inside: 2, blur: 6 }, {}],
    ["right, outside within blur reach", { edge: "right", inside: -3, blur: 6 }, {}],
    ["top, outside, opacity 0.5", { edge: "top", inside: -3, blur: 6, opacity: 0.5 }, {}],
    ["bottom, outside, stroke alpha", { edge: "bottom", inside: -3, blur: 6, stroke: "#e8a24a80" }, {}],
    ["left, outside, no blur", { edge: "left", inside: -3, blur: 0 }, {}],
    ["right, partly in, opacity only", { edge: "right", inside: 2, blur: 0, opacity: 0.5 }, {}],
    ["top, outside, rotated and scaled, zoomed, fractional pan", { edge: "top", inside: -3, blur: 4, rotation: 15, size: 1.25 }, { zoom: 1.5, pan: 0.37 }],
    ["bottom, partly in, zoomed, fractional pan", { edge: "bottom", inside: 2, blur: 3 }, { zoom: 2, pan: -0.61 }],
    ["left, outside, opacity 0.5 in a blurred group", { edge: "left", inside: -3, blur: 0, opacity: 0.5, parentBlur: 6 }, {}],
  ])("%s: matches the crop of a wider render; the edge shows ink iff the band is in view or blurs into it", (_, band, view) => {
    const doc = bandScene([band]);
    expect(cropError(doc, view)).toBeLessThanOrEqual(2);
    expect(edgeInk(draw(doc, view), band.edge) > 4).toBe(band.inside > 0 || band.blur > 0 || !!band.parentBlur);
  });

  it("bands drawn in turn with different and equal padding each look as they do alone", () => {
    const bands: Band[] = [
      { edge: "left", inside: -3, blur: 8 },
      { edge: "bottom", inside: 2, blur: 3 },
      { edge: "top", inside: -3, blur: 3 },
      { edge: "right", inside: 2, blur: 0, opacity: 0.5 },
    ];
    const all = draw(bandScene(bands), {});
    const alone = bands.map((b) => draw(bandScene([b]), {}).data);
    let max = 0;
    for (let i = 0; i < all.data.length; i++) max = Math.max(max, Math.abs(all.data[i]! - Math.min(...alone.map((a) => a[i]!))));
    expect(max).toBeLessThanOrEqual(2);
  });

  it("an opaque band in a blurred group blurs as one composite, like a band with that blur", () => {
    const a = draw(bandScene([{ edge: "left", inside: 25, blur: 0, parentBlur: 6 }]), {}).data;
    const b = draw(bandScene([{ edge: "left", inside: 25, blur: 6 }]), {}).data;
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThanOrEqual(2);
  });

  it("a halo past the layer pixel limit renders at lower resolution instead of being dropped", () => {
    const areas: number[] = [];
    const layer = (w: number, h: number) => (areas.push(w * h), createCanvas(w, h));
    const img = draw(bandScene([{ edge: "left", inside: -3, blur: 15, size: 40 }]), {}, 0, layer);
    expect(Math.max(...areas)).toBeLessThanOrEqual(1 << 24);
    expect(edgeInk(img, "left")).toBeGreaterThan(4);
  });
});
