import { cameraGroup, clone, getAnimation } from "./doc.js";
import { applyEase, reverseEase } from "./easing.js";
import { getProp, interpolate, setProp } from "./props.js";
import { markDrawing } from "./boil.js";
import { heldTime } from "./style.js";
import type { AnimaDocument, Animation, Keyframe, Track } from "./types.js";

/**
 * Seconds within which a time counts as on a key or clip boundary. Wrapping a frame time (f / fps, already rounded)
 * leaves it an ulp off the boundary, possibly before it: 30 / 25 % 1 = 0.19999999999999996.
 */
const BOUNDARY = 1e-9;

/** Map wall time to animation-local time according to the loop mode. */
export function localTime(anim: Animation, t: number): number {
  const d = anim.duration;
  if (d <= 0) return 0;
  if (anim.loop === "none") return Math.min(Math.max(t, 0), d);
  // Inside the first cycle return t untouched: modulo arithmetic drifts (0.7 -> 0.7000000000000002).
  if (t >= 0 && t < d) return t;
  if (anim.loop === "loop") {
    const r = ((t % d) + d) % d;
    return r < BOUNDARY || d - r < BOUNDARY ? 0 : r;
  }
  const cycle = ((t % (2 * d)) + 2 * d) % (2 * d);
  const r = cycle <= d ? cycle : 2 * d - cycle;
  return r < BOUNDARY ? 0 : d - r < BOUNDARY ? d : r;
}

export function sampleTrack(keys: Keyframe[], t: number): unknown {
  if (keys.length === 0) return undefined;
  const first = keys[0]!;
  if (t <= first.time) return first.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t < b.time - BOUNDARY) {
      const span = b.time - a.time;
      const p = span <= 0 ? 1 : Math.max(0, t - a.time) / span;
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
  return evaluateWith(doc, t, animId, applyAnimation);
}

/** evaluate() as drawn: doc.style cadence holds each drawing (see applyDrawing). Every renderer and export uses it. */
export function evaluateFrame(doc: AnimaDocument, t: number, animId?: string | null): AnimaDocument {
  return evaluateWith(doc, t, animId, applyDrawing);
}

function evaluateWith(doc: AnimaDocument, t: number, animId: string | null | undefined, apply: (out: AnimaDocument, anim: Animation, t: number) => void): AnimaDocument {
  const out = clone(doc);
  if (doc.animations.length === 0 || (animId === undefined && !doc.activeAnimation)) return out;
  const anim = getAnimation(doc, animId);
  apply(out, anim, localTime(anim, t));
  return out;
}

/** Apply an animation's tracks at local time t onto `out`, blended towards the current values by `weight`. */
export function applyAnimation(out: AnimaDocument, anim: Animation, t: number, weight = 1): void {
  for (const track of anim.tracks) {
    const node = out.nodes[track.nodeId];
    if (!node) continue;
    const v = sampleTrack(track.keys, t);
    if (v === undefined) continue;
    try {
      setProp(node, track.prop, weight >= 1 ? clone(v) : interpolate(getProp(node, track.prop), v, weight));
    } catch {
      // A track can outlive the property it targets (e.g. fill switched from solid to none): skip it.
    }
  }
}

/** applyAnimation at the drawing time `held` (default: the cadence hold of `t`); the camera group's own tracks stay smooth at `t`. */
export function applyDrawing(out: AnimaDocument, anim: Animation, t: number, held = heldTime(out, t, anim.duration)): void {
  applyAnimation(out, anim, held);
  markDrawing(out, held, anim.duration);
  const cam = held === t ? undefined : cameraGroup(out);
  if (cam) applyAnimation(out, { ...anim, tracks: anim.tracks.filter((tr) => tr.nodeId === cam.id) }, t);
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
