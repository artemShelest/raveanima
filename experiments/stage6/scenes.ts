import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEditor, getAnimation, type AnimaDocument, type DocStyle } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const OUT = join(HERE, "out");

export interface Scene {
  id: string;
  file: string;
  /** Applied with `style.set`, as the Stage 3 gate did; the fixture itself stays unstyled. */
  style?: DocStyle;
  about: string;
}

// The Stage 3 gate's hand-drawn setting ("Ink, on twos, Strong boil (2.9), seed 7").
const STAGE3_BOIL = 2.9;
const STAGE3_SEED = 7;

export const SCENES: Scene[] = [
  { id: "cat-camera", file: "fixtures/cat-camera.anima", about: "Stage 2 gate: tail wag, camera zoom and hand-keyed pan, smooth colour" },
  { id: "cat-twos-boil", file: "fixtures/cat-camera.anima", style: { cadence: 2, boil: STAGE3_BOIL, seed: STAGE3_SEED }, about: "Stage 2 cat on twos with Strong boil, colour" },
  { id: "cat-ink-twos-boil", file: "fixtures/cat-camera.anima", style: { cadence: 2, tone: "ink", boil: STAGE3_BOIL, seed: STAGE3_SEED }, about: "Stage 3 gate style: ink, on twos, Strong boil, seed 7" },
  { id: "cat-walk-traced", file: "fixtures/cat-walk-traced.anima", about: "Stage 4 B: Unlimited-SVG trace, recognised, then tail wag + walk + slower wag by gemma4" },
  { id: "cat-walk-threes", file: "fixtures/cat-walk-traced.anima", style: { cadence: 3 }, about: "The same walk on threes, no camera: holds of the whole scene" },
  { id: "street-ink", file: "fixtures/street-ink.anima", about: "Ink-style Experiment B (street, strokes, arm 1, t0 s42): the model chose on twos, ink, boil 10" },
  { id: "owl-interactive", file: "../../examples/owl-interactive.anima", about: "Upstream example: 3 animations and a state machine (hover, hoot)" },
];

export function loadScene(scene: Scene): AnimaDocument {
  const doc = readDocument(resolve(HERE, scene.file));
  if (!scene.style) return doc;
  const editor = createEditor(doc);
  editor.execute("style.set", scene.style);
  return editor.doc;
}

export function frameCount(doc: AnimaDocument): number {
  if (!doc.animations.length) return 1;
  return Math.max(1, Math.round(getAnimation(doc, doc.activeAnimation).duration * doc.fps));
}

/** Frames sampled in every player: a cadence hold (1 holds 0, 3 holds 2), quarter points, a hold pair mid-clip and the last frame. */
export function sampleFrames(doc: AnimaDocument): number[] {
  const n = frameCount(doc);
  const q = Math.floor(n / 4);
  const h = Math.floor(n / 2);
  const picks = [0, 1, 2, 3, q, q + 1, h + 1, 3 * q, n - 1];
  return [...new Set(picks.filter((f) => f >= 0 && f < n))].sort((a, b) => a - b);
}
