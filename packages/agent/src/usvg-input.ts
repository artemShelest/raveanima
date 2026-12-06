import { USVG_MAX_PIXELS, USVG_MAX_SIDE } from "./usvg-prep.js";

export const USVG_MAX_BYTES = 32 * 1024 * 1024;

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

export function checkImageSize(width: number, height: number): void {
  if (width < 1 || height < 1) throw new Error(`The image header gives no size (${width}x${height}).`);
  if (width > USVG_MAX_SIDE || height > USVG_MAX_SIDE || width * height > USVG_MAX_PIXELS) {
    throw new Error(`The image is ${width}x${height}; Unlimited-SVG takes at most ${USVG_MAX_SIDE} px per side and ${USVG_MAX_PIXELS / 1e6} MP.`);
  }
}

/** Byte, format and size limits, all from the bytes before decoding. */
export function checkImageHeader(b: Uint8Array): ImageFormat {
  if (b.length > USVG_MAX_BYTES) throw new Error(`The image is ${b.length} bytes; Unlimited-SVG takes at most ${USVG_MAX_BYTES / 2 ** 20} MiB.`);
  const { format, width, height } = imageHeader(b);
  checkImageSize(width, height);
  return format;
}

export function base64Payload(src: string): string {
  const m = /^data:[^,]*;base64,/i.exec(src);
  if (!m) throw new Error("The image is not embedded as base64 data; replace it from a file to vectorize it.");
  return src.slice(m[0].length);
}

export function dataUrlBytes(src: string): Uint8Array {
  const b64 = base64Payload(src);
  if ((b64.length * 3) / 4 > USVG_MAX_BYTES + 3) throw new Error(`The image is over ${USVG_MAX_BYTES / 2 ** 20} MiB, the Unlimited-SVG limit.`);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
