import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createCanvas, ImageData, loadImage } from "@napi-rs/canvas";
import {
  checkImageHeader, checkImageSize, dataUrlBytes, requireVectorRuntime, USVG_MAX_BYTES, vectorizeNodeSteps, vectorizeReference, vectorizeTarget,
  type RgbaImage, type VectorClient, type VectorizeResult,
} from "@raveanima/agent";
import type { ImageNode, Prep, ViewBox } from "@raveanima/core";
import type { Backend } from "./backend.js";

const REFERENCE_MAX_BYTES = 2 * 1024 * 1024;
const REFERENCE_MIN_SIDE = 256;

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
  checkImageSize(img.width, img.height);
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

async function runModel(client: VectorClient, model: string, bytes: Uint8Array, opts: VectorizeImageOptions) {
  checkImageHeader(bytes);
  await requireVectorRuntime(client, model, { encodePng, signal: opts.signal });
  const rgba = await decodeImage(bytes);
  let input: RgbaImage | undefined;
  const encodeInput = async (img: RgbaImage) => {
    input = img;
    const png = await encodePng(img);
    opts.onInput?.(png);
    return png;
  };
  const res = await vectorizeReference(client, model, rgba, { encodePng: encodeInput, signal: opts.signal });
  return { res, input: input! };
}

export async function vectorizeImage(backend: Backend, client: VectorClient, model: string, path: string, opts: VectorizeImageOptions = {}): Promise<VectorizeImageResult> {
  checkPlacement(opts);
  const { res, input } = await runModel(client, model, readImageFile(path), opts);
  const box = placeViewBox(await backend.document(), res.viewBox, opts);
  const name = opts.name ?? basename(path).replace(/\.[^.]*$/, "");
  const src = `data:image/jpeg;base64,${(await referenceJpeg(input, res.prep)).toString("base64")}`;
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

export async function vectorizeNode(backend: Backend, client: VectorClient, model: string, nodeId: string, opts: Omit<VectorizeImageOptions, keyof Placement> = {}): Promise<VectorizeImageResult> {
  const { src } = vectorizeTarget(await backend.document(), nodeId).image;
  const { res } = await runModel(client, model, dataUrlBytes(src), opts);
  const doc = await backend.document();
  if ((doc.nodes[nodeId] as ImageNode | undefined)?.src !== src) {
    throw new Error("The image changed while vectorizing; nothing was imported.");
  }
  const { target, steps } = vectorizeNodeSteps(doc, nodeId, res.svg, opts.name);
  const [, svg] = (await backend.batch(steps)) as [unknown, { id: string; nodes: number; warnings: string[] }];
  return { id: svg.id, referenceId: nodeId, box: target.box, nodes: svg.nodes, warnings: svg.warnings, stats: res.stats };
}
