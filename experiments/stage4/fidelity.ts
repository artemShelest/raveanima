import { createCanvas, type Image } from "@napi-rs/canvas";

export const BACKGROUND = "#ffffff";
export const DIFF_THRESHOLD = 32;

export interface Fidelity {
  meanAbsDiff: number;
  pctDiffering: number;
}

export function pixels(img: Image, w: number, h: number): Uint8ClampedArray {
  const ctx = createCanvas(w, h).getContext("2d");
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

export function diff(a: Uint8ClampedArray, b: Uint8ClampedArray): Fidelity {
  let sum = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = [0, 1, 2].map((c) => Math.abs(a[i + c]! - b[i + c]!));
    sum += d[0]! + d[1]! + d[2]!;
    if (Math.max(...d) > DIFF_THRESHOLD) differing++;
  }
  const n = a.length / 4;
  return { meanAbsDiff: +(sum / (3 * n)).toFixed(3), pctDiffering: +((100 * differing) / n).toFixed(3) };
}

export function compareSheet(panels: [string, Image][], w: number, h: number): Buffer {
  const pad = 16;
  const label = 32;
  const canvas = createCanvas(panels.length * (w + pad) + pad, h + label + pad);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e8e8e8";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  panels.forEach(([text, img], i) => {
    const x = pad + i * (w + pad);
    ctx.drawImage(img, x, label, w, h);
    ctx.fillStyle = "#222";
    ctx.font = "20px sans-serif";
    ctx.fillText(text, x, 24);
  });
  return canvas.toBuffer("image/png");
}
