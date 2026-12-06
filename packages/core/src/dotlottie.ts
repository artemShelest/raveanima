import { strToU8, zipSync, type Zippable } from "fflate";
import { exportLottieClip } from "./lottie.js";
import type { AnimaDocument, Animation } from "./types.js";

// dotLottie v2 (https://dotlottie.io/spec/2.0/): manifest.json, one Lottie file per animation under a/, images under i/.
const REST_POSE = "rest";
const ZIP_EPOCH = new Date(1980, 0, 1);
const SAFE_ID = /^[\w-]+$/;
const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg" };

type Json = Record<string, unknown>;

/** Every clip as an animation of one `.lottie` zip; the active clip is the initial one. */
export function exportDotLottie(doc: AnimaDocument, warnings: string[] = []): Uint8Array<ArrayBuffer> {
  const found: string[] = [];
  const files: Zippable = {};
  const clips: (Animation | null)[] = doc.animations.length ? doc.animations : [null];
  const ids = fileIds(clips.map((a) => a?.id ?? REST_POSE), found);
  const images = new Map<string, string>();
  const shared = (asset: Json): Json => {
    const src = asset.p;
    if (typeof src !== "string" || !src.startsWith("data:")) return asset;
    let name = images.get(src);
    if (!name) {
      const image = decodeDataUrl(src);
      if (!image) return asset;
      name = `img_${images.size + 1}.${image.ext}`;
      images.set(src, name);
      files[`i/${name}`] = image.bytes;
    }
    return { ...asset, u: "/i/", p: name, e: 0 };
  };
  clips.forEach((anim, i) => {
    const lottie = exportLottieClip(doc, anim, found);
    files[`a/${ids[i]}.json`] = strToU8(JSON.stringify({ ...lottie, assets: (lottie.assets as Json[]).map(shared) }));
  });
  const active = doc.animations.findIndex((a) => a.id === doc.activeAnimation);
  const manifest = { version: "2", generator: "RaveAnima", animations: ids.map((id) => ({ id })), initial: { animation: ids[Math.max(0, active)]! } };
  for (const sm of doc.stateMachines) found.push(`state machine "${sm.name}" not exported`);
  for (const a of doc.animations)
    if (a.loop === "none") found.push(`"${a.name}" plays once, but dotLottie keeps loop settings only in state machines: the player's loop setting decides`);
  warnings.push(...new Set(found));
  return zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...files }, { level: 9, mtime: ZIP_EPOCH }) as Uint8Array<ArrayBuffer>;
}

// Each id names a file in a/: unsafe ids, and repeats ignoring case (case-insensitive file systems), get clip-<n>.
function fileIds(ids: string[], warnings: string[]): string[] {
  const reserved = new Set(ids.map((id) => id.toLowerCase()));
  const taken = new Set<string>();
  const renamed: string[] = [];
  const out = ids.map((id, i) => {
    let safe = id;
    if (!SAFE_ID.test(id) || taken.has(id.toLowerCase())) {
      let n = i + 1;
      while (reserved.has(`clip-${n}`) || taken.has(`clip-${n}`)) n++;
      safe = `clip-${n}`;
      renamed.push(`"${id}" as ${safe}`);
    }
    taken.add(safe.toLowerCase());
    return safe;
  });
  if (renamed.length) warnings.push(`animation ids renamed to name dotLottie files: ${renamed.join(", ")}`);
  return out;
}

function decodeDataUrl(src: string): { bytes: Uint8Array; ext: string } | null {
  const m = /^data:([^;,]+)((?:;[^;,]*)*),(.*)$/s.exec(src);
  const ext = m && IMAGE_EXT[m[1]!.toLowerCase()];
  if (!m || !ext) return null;
  try {
    const bytes = /;base64/i.test(m[2]!) ? Uint8Array.from(atob(m[3]!), (c) => c.charCodeAt(0)) : strToU8(decodeURIComponent(m[3]!));
    return { bytes, ext };
  } catch {
    return null;
  }
}
