import { strToU8, zipSync, type Zippable } from "fflate";
import { exportLottieClip } from "./lottie.js";
import type { AnimaDocument } from "./types.js";

// dotLottie v2 (https://dotlottie.io/spec/2.0/): manifest.json and one Lottie file per animation under a/.
const REST_POSE = "rest";
const ZIP_EPOCH = new Date(1980, 0, 1);

/** Every clip as an animation of one `.lottie` zip; the active clip is the initial one. */
export function exportDotLottie(doc: AnimaDocument, warnings: string[] = []): Uint8Array<ArrayBuffer> {
  const found: string[] = [];
  const files: Zippable = {};
  const clips = doc.animations.length ? doc.animations : [null];
  const ids = clips.map((a) => a?.id ?? REST_POSE);
  const bad = ids.find((id) => !/^[\w-]+$/.test(id));
  if (bad !== undefined) throw new Error(`Animation id "${bad}" cannot name a dotLottie file: use letters, digits, _ and -`);
  clips.forEach((anim, i) => (files[`a/${ids[i]}.json`] = strToU8(JSON.stringify(exportLottieClip(doc, anim, found)))));
  const initial = doc.animations.find((a) => a.id === doc.activeAnimation)?.id ?? ids[0]!;
  const manifest = { version: "2", generator: "RaveAnima", animations: ids.map((id) => ({ id })), initial: { animation: initial } };
  for (const sm of doc.stateMachines) found.push(`state machine "${sm.name}" not exported`);
  for (const a of doc.animations)
    if (a.loop === "none") found.push(`"${a.name}" plays once, but dotLottie keeps loop settings only in state machines: the player's loop setting decides`);
  warnings.push(...new Set(found));
  return zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), ...files }, { level: 9, mtime: ZIP_EPOCH }) as Uint8Array<ArrayBuffer>;
}
