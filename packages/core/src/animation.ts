import { clone, getAnimation } from "./doc.js";
import { applyEase, reverseEase } from "./easing.js";
import { interpolate, setProp } from "./props.js";
import type { AnimaDocument, Animation, Keyframe, Track } from "./types.js";

/** Map wall time to animation-local time according to the loop mode. */
export function localTime(anim: Animation, t: number): number {
  const d = anim.duration;
  if (d <= 0) return 0;
  if (anim.loop === "none") return Math.min(Math.max(t, 0), d);
  // Inside the first cycle return t untouched: modulo arithmetic drifts (0.7 -> 0.7000000000000002).
  if (t >= 0 && t < d) return t;
  if (anim.loop === "loop") return ((t % d) + d) % d;
  const cycle = ((t % (2 * d)) + 2 * d) % (2 * d);
  return cycle <= d ? cycle : 2 * d - cycle;
}

export function sampleTrack(keys: Keyframe[], t: number): unknown {
  if (keys.length === 0) return undefined;
  const first = keys[0]!;
  if (t <= first.time) return first.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t < b.time) {
      const span = b.time - a.time;
      const p = span <= 0 ? 1 : (t - a.time) / span;
      return interpolate(a.value, b.value, applyEase(a.ease, p));
    }
  }
  return keys[keys.length - 1]!.value;
}

/**
 * A copy of the document with every track of the animation applied at time `t` (seconds).
 * The source document is never mutated, so the editor keeps the authored "rest pose".
 */
export function evaluate(doc: AnimaDocument, t: number, animId?: string | null): AnimaDocument {
  const out = clone(doc);
  if (doc.animations.length === 0 || (animId === undefined && !doc.activeAnimation)) return out;
  const anim = getAnimation(doc, animId);
  const lt = localTime(anim, t);
  for (const track of anim.tracks) applyTrack(out, track, lt);
  return out;
}

function applyTrack(doc: AnimaDocument, track: Track, t: number): void {
  const node = doc.nodes[track.nodeId];
  if (!node) return;
  const v = sampleTrack(track.keys, t);
  if (v === undefined) return;
  try {
    setProp(node, track.prop, clone(v));
  } catch {
    // A track can outlive the property it targets (e.g. fill switched from solid to none): skip it.
  }
}

export function upsertKey(track: Track, key: Keyframe): void {
  const i = track.keys.findIndex((k) => Math.abs(k.time - key.time) < 1e-6);
  if (i >= 0) track.keys[i] = key;
  else {
    track.keys.push(key);
    track.keys.sort((a, b) => a.time - b.time);
  }
}

/**
 * Keys extended by copies of the whole key span until `until` (seconds). Copies share their seam key with the
 * previous copy; that key keeps its value and takes the ease of the copy's first segment.
 */
export function repeatKeys(keys: Keyframe[], until: number, mode: "cycle" | "pingpong"): Keyframe[] {
  const t0 = keys[0]!.time;
  const span = keys[keys.length - 1]!.time - t0;
  const forward = keys.map((k) => ({ at: k.time - t0, value: k.value, ease: k.ease }));
  const backward = [...keys].reverse().map((k, i, r) => ({ at: t0 + span - k.time, value: k.value, ease: reverseEase(r[i + 1]?.ease ?? k.ease) }));
  const out = keys.map((k) => ({ ...k, value: clone(k.value) }));
  for (let c = 1; ; c++) {
    const copy = mode === "pingpong" && c % 2 === 1 ? backward : forward;
    const start = t0 + c * span;
    for (let j = 1; j < copy.length; j++) {
      const time = +(start + copy[j]!.at).toFixed(6);
      if (time > until + 1e-6) return out;
      if (j === 1) out[out.length - 1]!.ease = clone(copy[0]!.ease);
      out.push({ time, value: clone(copy[j]!.value), ease: clone(copy[j]!.ease) });
    }
  }
}
