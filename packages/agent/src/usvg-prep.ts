import type { Prep } from "@raveanima/core";

// Port of experiments/stage4/unlimited_svg.py `prepare` under Pillow 13.0.0 (docs/ARCHITECTURE.md, packages/agent).

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export const USVG_SIZE = 2048;
export const USVG_PAD = 127;
export const USVG_MAX_SIDE = 8192;
export const USVG_MAX_PIXELS = 32_000_000;
const ALPHA_BACKGROUND = "#ffffff";
const PRECISION_BITS = 32 - 8 - 2;
const BICUBIC_SUPPORT = 2;

function roundHalfEven(v: number): number {
  const f = Math.floor(v);
  const d = v - f;
  if (d !== 0.5) return d < 0.5 ? f : f + 1;
  return f % 2 === 0 ? f : f + 1;
}

export function flattenAlpha(img: RgbaImage): { image: RgbaImage; alpha: boolean } {
  const src = img.data;
  const out = new Uint8ClampedArray(src.length);
  let alpha = false;
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (a !== 255) alpha = true;
    for (let c = 0; c < 3; c++) {
      const t = 255 * (255 - a) + src[i + c] * a + 128;
      out[i + c] = ((t >> 8) + t) >> 8;
    }
    out[i + 3] = 255;
  }
  return { image: { width: img.width, height: img.height, data: out }, alpha };
}

export function containSize(width: number, height: number, size = USVG_SIZE): { width: number; height: number } {
  const ratio = width / height;
  if (ratio > 1) return { width: size, height: roundHalfEven((height / width) * size) };
  if (ratio < 1) return { width: roundHalfEven((width / height) * size), height: size };
  return { width: size, height: size };
}

function bicubic(x: number): number {
  if (x < 0) x = -x;
  if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * -0.5;
  return 0;
}

interface Coeffs {
  ksize: number;
  bounds: Int32Array;
  kk: Int32Array;
}

function coeffs(inSize: number, outSize: number): Coeffs {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = BICUBIC_SUPPORT * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const invFilterscale = 1 / filterscale;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Int32Array(outSize * ksize);
  const w = new Float64Array(ksize);
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
    const xmax = Math.min(Math.trunc(center + support + 0.5), inSize) - xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      w[x] = bicubic((x + xmin - center + 0.5) * invFilterscale);
      ww += w[x];
    }
    for (let x = 0; x < xmax; x++) {
      const v = (ww !== 0 ? w[x] / ww : w[x]) * (1 << PRECISION_BITS);
      kk[xx * ksize + x] = Math.trunc(v < 0 ? v - 0.5 : v + 0.5);
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}

const clip8 = (ss: number) => Math.min(Math.max(ss >> PRECISION_BITS, 0), 255);

function horizontal(img: RgbaImage, outW: number, rowOffset: number, rows: number, c: Coeffs): RgbaImage {
  const out = new Uint8ClampedArray(outW * rows * 4);
  const src = img.data;
  for (let yy = 0; yy < rows; yy++) {
    const inRow = (yy + rowOffset) * img.width * 4;
    for (let xx = 0; xx < outW; xx++) {
      const xmin = c.bounds[xx * 2];
      const xmax = c.bounds[xx * 2 + 1];
      const k = xx * c.ksize;
      let s0 = 1 << (PRECISION_BITS - 1), s1 = s0, s2 = s0;
      for (let x = 0; x < xmax; x++) {
        const p = inRow + (x + xmin) * 4;
        const w = c.kk[k + x];
        s0 += src[p] * w;
        s1 += src[p + 1] * w;
        s2 += src[p + 2] * w;
      }
      const o = (yy * outW + xx) * 4;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
      out[o + 3] = 255;
    }
  }
  return { width: outW, height: rows, data: out };
}

function vertical(img: RgbaImage, outH: number, c: Coeffs): RgbaImage {
  const width = img.width;
  const out = new Uint8ClampedArray(width * outH * 4);
  const src = img.data;
  for (let yy = 0; yy < outH; yy++) {
    const ymin = c.bounds[yy * 2];
    const ymax = c.bounds[yy * 2 + 1];
    const k = yy * c.ksize;
    for (let xx = 0; xx < width; xx++) {
      let s0 = 1 << (PRECISION_BITS - 1), s1 = s0, s2 = s0;
      for (let y = 0; y < ymax; y++) {
        const p = ((y + ymin) * width + xx) * 4;
        const w = c.kk[k + y];
        s0 += src[p] * w;
        s1 += src[p + 1] * w;
        s2 += src[p + 2] * w;
      }
      const o = (yy * width + xx) * 4;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
      out[o + 3] = 255;
    }
  }
  return { width, height: outH, data: out };
}

/** Pillow `Image.resize(size, BICUBIC)` of an RGB image; input alpha is ignored, output alpha is 255. */
export function resizeBicubic(img: RgbaImage, width: number, height: number): RgbaImage {
  const needH = width !== img.width;
  const needV = height !== img.height;
  if (!needH && !needV) return { width, height, data: img.data.slice() };
  const dy = img.height - height;
  if (dy > 0 && dy > (img.width - width) * 2) {
    const v = needV ? vertical(img, height, coeffs(img.height, height)) : img;
    return needH ? horizontal(v, width, 0, height, coeffs(img.width, width)) : v;
  }
  if (!needV) return horizontal(img, width, 0, height, coeffs(img.width, width));
  const vc = coeffs(img.height, height);
  const first = vc.bounds[0];
  const last = vc.bounds[height * 2 - 2] + vc.bounds[height * 2 - 1];
  const bounds = vc.bounds.map((b, i) => (i % 2 === 0 ? b - first : b));
  const h = needH ? horizontal(img, width, first, last - first, coeffs(img.width, width)) : img;
  return vertical(h, height, { ...vc, bounds: needH ? bounds : vc.bounds });
}

function pad(fitted: RgbaImage, x: number, y: number): RgbaImage {
  const data = new Uint8ClampedArray(USVG_SIZE * USVG_SIZE * 4).fill(USVG_PAD);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const rowBytes = fitted.width * 4;
  for (let row = 0; row < fitted.height; row++) {
    const from = row * rowBytes;
    data.set(fitted.data.subarray(from, from + rowBytes), ((row + y) * USVG_SIZE + x) * 4);
  }
  return { width: USVG_SIZE, height: USVG_SIZE, data };
}

function checkInput(img: RgbaImage): void {
  const { width, height } = img;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Unlimited-SVG input size must be positive integers, got ${width}x${height}`);
  }
  if (width > USVG_MAX_SIDE || height > USVG_MAX_SIDE || width * height > USVG_MAX_PIXELS) {
    throw new Error(
      `Unlimited-SVG input ${width}x${height} is too large: at most ${USVG_MAX_SIDE} px per side and ${USVG_MAX_PIXELS / 1e6} MP`,
    );
  }
  if (img.data.length !== width * height * 4) {
    throw new Error(`Unlimited-SVG input data has ${img.data.length} bytes, expected ${width * height * 4} (RGBA)`);
  }
}

/** `alphaFlatten` is set when any pixel is not opaque; Python sets it for any image with an alpha channel. */
export function prepareUnlimitedSvg(img: RgbaImage): { image: RgbaImage; prep: Prep } {
  checkInput(img);
  const flat = flattenAlpha(img);
  const size = containSize(img.width, img.height);
  if (size.width < 1 || size.height < 1) {
    throw new Error(`Unlimited-SVG input ${img.width}x${img.height} is too narrow to fit ${USVG_SIZE} px`);
  }
  const fitted = resizeBicubic(flat.image, size.width, size.height);
  const padX = roundHalfEven((USVG_SIZE - size.width) * 0.5);
  const padY = roundHalfEven((USVG_SIZE - size.height) * 0.5);
  const prep: Prep = {
    source: { width: img.width, height: img.height },
    processed: { width: USVG_SIZE, height: USVG_SIZE },
    fitted: size,
    padX,
    padY,
    alphaFlatten: flat.alpha ? ALPHA_BACKGROUND : null,
  };
  return { image: pad(fitted, padX, padY), prep };
}
