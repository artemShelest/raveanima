import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createCanvas, ImageData, loadImage } from "@napi-rs/canvas";
import { checkVectorRuntime, USVG_MAX_PIXELS, USVG_MAX_SIDE, vectorizeReference, type RgbaImage, type VectorClient, type VectorizeResult } from "@raveanima/agent";
import type { Prep, ViewBox } from "@raveanima/core";
import type { Backend } from "./backend.js";

export const USVG_MAX_BYTES = 32 * 1024 * 1024;
const REFERENCE_MAX_BYTES = 2 * 1024 * 1024;
const REFERENCE_MIN_SIDE = 256;

export type ImageFormat = "png" | "jpeg" | "webp";

const tagAt = (b: Uint8Array, at: number, tag: string) => [...tag].every((ch, i) => b[at + i] === ch.charCodeAt(0));

function jpegSize(b: Uint8Array, v: DataView): { width: number; height: number } {
  let i = 2;
  while (i + 9 <= b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xff) i++;
    else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
    else if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) i += 2;
    else if (m === 0xd9 || m === 0xda) break;
    else i += 2 + v.getUint16(i + 2);
  }
  throw new Error("The JPEG has no readable frame header.");
}

function webpSize(b: Uint8Array, v: DataView): { width: number; height: number } {
  if (tagAt(b, 12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  if (tagAt(b, 12, "VP8L") && b[20] === 0x2f) {
    const bits = v.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (tagAt(b, 12, "VP8X")) return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  throw new Error("The WebP has no readable frame header.");
}

/** Size from the file header, before EXIF orientation (the limits are symmetric). */
export function imageHeader(b: Uint8Array): { format: ImageFormat; width: number; height: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && tagAt(b, 0, "\x89PNG\r\n\x1a\n") && tagAt(b, 12, "IHDR")) return { format: "png", width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length >= 30 && tagAt(b, 0, "RIFF") && tagAt(b, 8, "WEBP")) return { format: "webp", ...webpSize(b, v) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return { format: "jpeg", ...jpegSize(b, v) };
  throw new Error("Unlimited-SVG takes a PNG, JPEG or WebP image.");
}

function checkSize(width: number, height: number): void {
  if (width < 1 || height < 1) throw new Error(`The image header gives no size (${width}x${height}).`);
  if (width > USVG_MAX_SIDE || height > USVG_MAX_SIDE || width * height > USVG_MAX_PIXELS) {
    throw new Error(`The image is ${width}x${height}; Unlimited-SVG takes at most ${USVG_MAX_SIDE} px per side and ${USVG_MAX_PIXELS / 1e6} MP.`);
  }
}

export function checkImageHeader(b: Uint8Array): ImageFormat {
  const { format, width, height } = imageHeader(b);
  checkSize(width, height);
  return format;
}

export function readImageFile(path: string): Buffer {
  // O_NONBLOCK: opening a FIFO must not hang before fstat rejects it.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${path} is not a file.`);
    if (st.size > USVG_MAX_BYTES) throw new Error(`${path} is ${st.size} bytes; Unlimited-SVG takes at most ${USVG_MAX_BYTES / 2 ** 20} MiB.`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Skia applies EXIF orientation (as Pillow's exif_transpose) and converts ICC/gAMA-tagged images to sRGB (Pillow does
// not); see docs/UNLIMITED_SVG.md#cli-and-mcp.
export async function decodeImage(bytes: Uint8Array): Promise<RgbaImage> {
  checkImageHeader(bytes);
  const img = await loadImage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  checkSize(img.width, img.height);
  const ctx = createCanvas(img.width, img.height).getContext("2d");
  ctx.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
}

export async function encodePng(img: RgbaImage): Promise<Uint8Array> {
  const canvas = createCanvas(img.width, img.height);
  canvas.getContext("2d").putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return canvas.encode("png");
}

/** The fitted region of the model input, as JPEG within REFERENCE_MAX_BYTES: the document keeps it in undo history. */
async function referenceJpeg(input: RgbaImage, prep: Prep): Promise<Buffer> {
  const full = createCanvas(input.width, input.height);
  full.getContext("2d").putImageData(new ImageData(input.data, input.width, input.height), 0, 0);
  const { width: fw, height: fh } = prep.fitted;
  for (let k = 1; ; k /= 2) {
    const c = createCanvas(Math.max(1, Math.round(fw * k)), Math.max(1, Math.round(fh * k)));
    c.getContext("2d").drawImage(full, prep.padX, prep.padY, fw, fh, 0, 0, c.width, c.height);
    const jpeg = await c.encode("jpeg", 90);
    if (jpeg.length <= REFERENCE_MAX_BYTES || Math.max(c.width, c.height) <= REFERENCE_MIN_SIDE) return jpeg;
  }
}

export interface Placement {
  width?: number;
  x?: number;
  y?: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Default: fit the whole artboard, centred. `x`, `y` are the top-left, as in `import.svg`. */
export function placeViewBox(artboard: { width: number; height: number }, viewBox: ViewBox, p: Placement): Box {
  const [, , vw, vh] = viewBox;
  const width = p.width ?? vw * Math.min(artboard.width / vw, artboard.height / vh);
  const height = (vh * width) / vw;
  return { x: p.x ?? (artboard.width - width) / 2, y: p.y ?? (artboard.height - height) / 2, width, height };
}

export interface VectorizeImageOptions extends Placement {
  name?: string;
  signal?: AbortSignal;
  onInput?: (png: Uint8Array) => void;
}

export interface VectorizeImageResult {
  id: string;
  referenceId: string;
  box: Box;
  nodes: number;
  warnings: string[];
  stats: VectorizeResult["stats"];
}

function checkPlacement({ width, x, y }: Placement): void {
  if (width !== undefined && !(width > 0 && Number.isFinite(width))) throw new Error(`width must be a positive number, got ${width}.`);
  for (const [k, n] of Object.entries({ x, y })) if (n !== undefined && !Number.isFinite(n)) throw new Error(`${k} must be a number, got ${n}.`);
}

export async function vectorizeImage(backend: Backend, client: VectorClient, model: string, path: string, opts: VectorizeImageOptions = {}): Promise<VectorizeImageResult> {
  checkPlacement(opts);
  const bytes = readImageFile(path);
  checkImageHeader(bytes);
  const check = await checkVectorRuntime(client, model, { encodePng, signal: opts.signal });
  if (check.status !== "ok") throw new Error(`${check.message} Nothing was imported.`);
  const rgba = await decodeImage(bytes);
  let input: RgbaImage | undefined;
  const encodeInput = async (img: RgbaImage) => {
    input = img;
    const png = await encodePng(img);
    opts.onInput?.(png);
    return png;
  };
  const res = await vectorizeReference(client, model, rgba, { encodePng: encodeInput, signal: opts.signal });
  const box = placeViewBox(await backend.document(), res.viewBox, opts);
  const name = opts.name ?? basename(path).replace(/\.[^.]*$/, "");
  const src = `data:image/jpeg;base64,${(await referenceJpeg(input!, res.prep)).toString("base64")}`;
  const [ref, svg] = (await backend.batch([
    {
      command: "node.add",
      params: {
        type: "image",
        select: false,
        props: { name: `${name} reference`, visible: false, src, width: box.width, height: box.height, transform: { x: box.x + box.width / 2, y: box.y + box.height / 2 } },
      },
    },
    { command: "import.svg", params: { svg: res.svg, name, width: box.width, x: box.x, y: box.y } },
  ])) as [{ id: string }, { id: string; nodes: number; warnings: string[] }];
  return { id: svg.id, referenceId: ref.id, box, nodes: svg.nodes, warnings: svg.warnings, stats: res.stats };
}
