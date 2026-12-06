// Stage 6, step 1: every scene through the real exporters, plus RaveAnima's own reference frames.
// npx tsx experiments/stage6/export.ts [--video]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createEditor, docStyle, embedHtml, exportDotLottie, exportLottie, exportSvg, type AnimaDocument, type DocStyle } from "@raveanima/core";
import { writeDocument } from "../../packages/headless/src/io.js";
import { renderPng, renderVideo } from "../../packages/headless/src/render.js";
import { boilBakeKeys } from "./boil-bake.js";
import { flipbookSvg } from "./flipbook.js";
import { HERE, loadScene, OUT, sampleFrames, SCENES, frameCount } from "./scenes.js";

const PLAYER_JS = resolve(HERE, "../../packages/player/dist/anima-player.iife.js");

function countKeys(lottie: unknown): number {
  let n = 0;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.a === 1 && Array.isArray(o.k)) n += o.k.length;
      Object.values(o).forEach(walk);
    }
  };
  walk(lottie);
  return n;
}

function restyled(doc: AnimaDocument, style: DocStyle): AnimaDocument {
  // The editor edits the document it is given in place.
  const editor = createEditor(structuredClone(doc));
  editor.execute("style.set", style);
  return editor.doc;
}

async function renderSamples(doc: AnimaDocument, dir: string, samples: number[]) {
  mkdirSync(dir, { recursive: true });
  for (const f of samples) writeFileSync(join(dir, `f${f}.png`), await renderPng(doc, { time: f / doc.fps }));
}

async function main() {
  const { values } = parseArgs({ options: { video: { type: "boolean", default: false } } });
  if (!existsSync(PLAYER_JS)) throw new Error(`Build the player first: npm run build -w @raveanima/player (${PLAYER_JS} missing)`);
  const playerJs = readFileSync(PLAYER_JS, "utf8");
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "anima-player.iife.js"), playerJs);
  writeFileSync(join(OUT, "scenes.json"), JSON.stringify(SCENES.map((s) => s.id)));
  for (const scene of SCENES) {
    const doc = loadScene(scene);
    const dir = join(OUT, scene.id);
    mkdirSync(dir, { recursive: true });
    const samples = sampleFrames(doc);
    const style = docStyle(doc);

    writeDocument(join(dir, "scene.anima"), doc);
    writeFileSync(join(dir, "scene.min.anima"), JSON.stringify(doc));
    const warnings: string[] = [];
    const lottie = exportLottie(doc, undefined, warnings);
    writeFileSync(join(dir, "lottie.json"), JSON.stringify(lottie));
    const clips: { id: string; frames: number }[] = [];
    if (doc.animations.length > 1)
      for (const a of doc.animations) {
        const clip = exportLottie(doc, a.id);
        writeFileSync(join(dir, `lottie-${a.id}.json`), JSON.stringify(clip));
        clips.push({ id: a.id, frames: clip.op as number });
      }
    const dotLottieWarnings: string[] = [];
    writeFileSync(join(dir, "scene.lottie"), exportDotLottie(doc, dotLottieWarnings));
    writeFileSync(join(dir, "static.svg"), exportSvg(doc, 0));
    const flip = flipbookSvg(doc);
    writeFileSync(join(dir, "flipbook.svg"), flip.svg);
    writeFileSync(join(dir, "embed.html"), embedHtml(doc, playerJs));
    const bake = boilBakeKeys(doc);
    if (bake) writeFileSync(join(dir, "boil-bake.json"), bake.json);

    await renderSamples(doc, join(dir, "ref"), samples);
    // Controls: what a player that drops boil, or also ignores the cadence holds, would match.
    if (style.boil > 0) await renderSamples(restyled(doc, { boil: 0 }), join(dir, "ref-noboil"), samples);
    if (style.cadence > 1) await renderSamples(restyled(doc, { boil: 0, cadence: 1 }), join(dir, "ref-smooth"), samples);
    if (values.video) for (const ext of ["mp4", "webm"]) await renderVideo(doc, join(dir, `video.${ext}`));

    const manifest = {
      id: scene.id,
      about: scene.about,
      width: doc.width,
      height: doc.height,
      fps: doc.fps,
      frames: frameCount(doc),
      samples,
      style,
      camera: !!doc.camera,
      loop: doc.animations.find((a) => a.id === doc.activeAnimation)?.loop ?? null,
      animationIds: doc.animations.map((a) => a.id),
      activeAnimation: doc.activeAnimation,
      stateMachines: doc.stateMachines?.length ?? 0,
      nodes: Object.keys(doc.nodes).length,
      lottie: { warnings, layers: (lottie.layers as unknown[]).length, keyframes: countKeys(lottie) },
      dotLottie: { warnings: dotLottieWarnings, clips },
      flipbookDrawings: flip.drawings,
      boilBake: bake && { drawings: bake.drawings, shapes: bake.shapes },
    };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
    console.log(`${scene.id}: ${samples.length} samples, ${warnings.length} Lottie warnings, flipbook ${flip.drawings} drawings`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
