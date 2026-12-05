import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { createDocument, createEditor, exportSvg, imageFilter, type AnimaDocument, type Tone } from "@raveanima/core";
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
  it.each<Tone>(["color", "mono", "ink"])("PNG and rasterised SVG agree in %s on twos, and differ from the smooth colour frame", async (tone) => {
    const doc = scene({ cadence: 2, tone });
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
});
