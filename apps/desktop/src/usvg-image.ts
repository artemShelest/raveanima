import { checkImageHeader, checkImageSize, USVG_MAX_BYTES, type RgbaImage, type UsvgPrepare } from "@raveanima/agent";

export function dataUrlBytes(src: string): Uint8Array {
  const m = /^data:([^,]*?);base64,/i.exec(src);
  if (!m) throw new Error("Vectorize needs an image embedded as base64 data; replace the image from a file.");
  const b64 = src.slice(m[0].length);
  if ((b64.length * 3) / 4 > USVG_MAX_BYTES + 3) throw new Error(`The image is over ${USVG_MAX_BYTES / 2 ** 20} MiB, the Unlimited-SVG limit.`);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Same as the headless Skia decoder (docs/UNLIMITED_SVG.md#cli-and-mcp): EXIF orientation applied, ICC-tagged colours
// converted to sRGB. Engines that reject an option value throw TypeError; the <img> fallback does the same by default.
async function decodable(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image", premultiplyAlpha: "none", colorSpaceConversion: "default" });
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvas2d(width: number, height: number): CanvasRenderingContext2D {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No 2D canvas available to decode the image.");
  return ctx;
}

export async function decodeImage(bytes: Uint8Array): Promise<RgbaImage> {
  const format = checkImageHeader(bytes);
  const source = await decodable(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${format}` }));
  try {
    const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    checkImageSize(width, height);
    const ctx = canvas2d(width, height);
    ctx.drawImage(source, 0, 0);
    return { width, height, data: ctx.getImageData(0, 0, width, height).data };
  } finally {
    if (!(source instanceof HTMLImageElement)) source.close();
  }
}

export async function encodePng(img: RgbaImage): Promise<Uint8Array> {
  const ctx = canvas2d(img.width, img.height);
  ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => ctx.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed."))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

type Prepared = Awaited<ReturnType<UsvgPrepare>>;
type WorkerReply = ({ ok: true } & Prepared) | { ok: false; message: string };

/** `prepareUnlimitedSvg` off the UI thread; transfers (detaches) `img.data`. */
export function prepareInWorker(signal?: AbortSignal): UsvgPrepare {
  return (img) =>
    new Promise<Prepared>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const worker = new Worker(new URL("./usvg.worker.ts", import.meta.url), { type: "module" });
      const abort = () => {
        worker.terminate();
        reject(signal?.reason);
      };
      const finish = () => {
        worker.terminate();
        signal?.removeEventListener("abort", abort);
      };
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = (e: MessageEvent<WorkerReply>) => {
        finish();
        if (e.data.ok) resolve({ image: e.data.image, prep: e.data.prep });
        else reject(new Error(e.data.message));
      };
      worker.onerror = (e) => {
        finish();
        reject(new Error(e.message || "The image worker failed to start."));
      };
      worker.postMessage(img, [img.data.buffer]);
    });
}
