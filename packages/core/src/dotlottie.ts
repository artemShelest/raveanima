import { strToU8, zipSync, type Zippable } from "fflate";
import { dotLottieStateMachine, type DotLottieClip, type DotLottieLayers } from "./dotlottie-sm.js";
import { exportLottieClip } from "./lottie.js";
import type { AnimaDocument, Animation } from "./types.js";

// dotLottie v2 (https://dotlottie.io/spec/2.0/): manifest.json, one Lottie file per animation under a/, images under
// i/, state machines under s/.
const REST_POSE = "rest";
const ZIP_EPOCH = new Date(1980, 0, 1);
const SAFE_ID = /^[\w-]+$/;
const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg" };

type Json = Record<string, unknown>;

/** Every clip as an animation of one `.lottie` zip, the active clip initial, and every state machine. */
export function exportDotLottie(doc: AnimaDocument, warnings: string[] = []): Uint8Array<ArrayBuffer> {
  const found: string[] = [];
  const files: Zippable = {};
  const clipIds = new Set(doc.animations.map((a) => a.id));
  const restState = doc.stateMachines.some((sm) => sm.states.some((s) => !s.animation || !clipIds.has(s.animation)));
  const clips: (Animation | null)[] = [...doc.animations, ...(restState || !doc.animations.length ? [null] : [])];
  const ids = fileIds(clips.map((a) => a?.id ?? REST_POSE), "animation", found);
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
  let layers: DotLottieLayers = { nodes: new Set(), names: [] };
  clips.forEach((anim, i) => {
    const lottie = exportLottieClip(doc, anim, found);
    // exportLottieClip numbers a top-level node's layer ind = root.length - its root index.
    if (!i)
      layers = {
        nodes: new Set((lottie.layers as Json[]).flatMap((l) => doc.root[doc.root.length - (l.ind as number)] ?? [])),
        names: (lottie.layers as Json[]).map((l) => String(l.nm)),
      };
    files[`a/${ids[i]}.json`] = strToU8(JSON.stringify({ ...lottie, assets: (lottie.assets as Json[]).map(shared) }));
  });

  const clipOf = (animation: string | null): DotLottieClip => {
    const i = clips.findIndex((a) => (a ? a.id === animation : !animation || !clipIds.has(animation)));
    return { id: ids[i]!, loop: clips[i]?.loop ?? null };
  };
  const machines = doc.stateMachines.flatMap((sm) => {
    const json = dotLottieStateMachine(doc, sm, clipOf, layers, found);
    return json ? [{ sm, json }] : [];
  });
  const smIds = fileIds(machines.map((m) => m.sm.id), "state machine", found);
  machines.forEach(({ sm, json }, i) => {
    files[`s/${smIds[i]}.json`] = strToU8(JSON.stringify(json));
    found.push(`state machine "${sm.name}" is ${smIds[i]}: dotlottie-web runs it only when the page passes stateMachineId "${smIds[i]}"`);
  });
  const played = new Set(machines.flatMap(({ json }) => (json.states as Json[]).map((s) => s.animation)));
  clips.forEach((a, i) => {
    if (a?.loop === "none" && !played.has(ids[i]))
      found.push(`"${a.name}" plays once, but dotLottie keeps loop settings only in state machines: the player's loop setting decides`);
  });

  const active = doc.animations.findIndex((a) => a.id === doc.activeAnimation);
  const manifest = {
    version: "2",
    generator: "RaveAnima",
    animations: ids.map((id) => ({ id })),
    ...(machines.length ? { stateMachines: machines.map(({ sm }, i) => ({ id: smIds[i]!, name: sm.name })) } : {}),
    initial: { animation: ids[Math.max(0, active)]!, ...(machines[0]?.sm === doc.stateMachines[0] ? { stateMachine: smIds[0]! } : {}) },
  };
  warnings.push(...new Set(found));
  return zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...files }, { level: 9, mtime: ZIP_EPOCH }) as Uint8Array<ArrayBuffer>;
}

// Each id names a file: unsafe ids, and repeats ignoring case (case-insensitive file systems), get <kind>-<n>.
function fileIds(ids: string[], kind: "animation" | "state machine", warnings: string[]): string[] {
  const prefix = kind === "animation" ? "clip" : "sm";
  const reserved = new Set(ids.map((id) => id.toLowerCase()));
  const taken = new Set<string>();
  const renamed: string[] = [];
  const out = ids.map((id, i) => {
    let safe = id;
    if (!SAFE_ID.test(id) || taken.has(id.toLowerCase())) {
      let n = i + 1;
      while (reserved.has(`${prefix}-${n}`) || taken.has(`${prefix}-${n}`)) n++;
      safe = `${prefix}-${n}`;
      renamed.push(`"${id}" as ${safe}`);
    }
    taken.add(safe.toLowerCase());
    return safe;
  });
  if (renamed.length) warnings.push(`${kind} ids renamed to name dotLottie files: ${renamed.join(", ")}`);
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
