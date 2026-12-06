// Pingpong baked into Lottie: each clip set to pingpong, its Lottie drawn by Skottie against RaveAnima's own render,
// on the forward half and on the mirrored frames (plus three subframes); the control is the unbaked loop, what a
// player would show unbaked. Each case is also written as out/pingpong-<case>/ for players.mjs, whose lottie-web and
// dotLottie frames a rerun scores too (README.md#run).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { loadImage } from "@napi-rs/canvas";
import { createEditor, exportDotLottie, exportLottie, getAnimation, type AnimaDocument, type DocStyle } from "@raveanima/core";
import { renderPng } from "../../packages/headless/src/render.js";
import { diff, pixels } from "../stage4/fidelity.js";
import { HERE, loadScene, OUT, SCENES } from "./scenes.js";

const CASES: { id: string; scene: string; style?: DocStyle; duration?: number }[] = [
  { id: "cat-camera", scene: "cat-camera" },
  { id: "cat-twos", scene: "cat-camera", style: { cadence: 2 } },
  { id: "cat-twos-cut", scene: "cat-camera", style: { cadence: 2 }, duration: 2.51 },
  { id: "cat-walk-traced", scene: "cat-walk-traced" },
  { id: "cat-walk-threes", scene: "cat-walk-threes" },
  { id: "owl-idle", scene: "owl-interactive" },
];
const FILE_PLAYERS = ["lottie-web", "dotlottie"];

const mean = (xs: number[]) => (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3);
const cell = (xs: number[]) => (xs.length ? `${mean(xs)} / ${Math.max(...xs).toFixed(3)}` : "");

async function main() {
  const CK = await createRequire(join(HERE, "package.json"))("canvaskit-wasm/bin/full/canvaskit.js")();
  const players = ["skottie", ...FILE_PLAYERS];
  console.log(`| Clip | ${players.map((p) => `${p} forward | ${p} mirrored`).join(" | ")} | control: unbaked loop | Lottie KB unbaked / baked |`);
  console.log(`| --- |${" --- |".repeat(2 * players.length + 2)}`);
  for (const c of CASES) {
    const ed = createEditor(structuredClone(loadScene(SCENES.find((s) => s.id === c.scene)!)));
    if (c.style) ed.execute("style.set", c.style);
    const anim = getAnimation(ed.doc, ed.doc.activeAnimation);
    ed.execute("anim.update", { id: anim.id, loop: "pingpong", ...(c.duration ? { duration: c.duration } : {}) });
    const doc: AnimaDocument = ed.doc;
    const baked = exportLottie(doc);
    const control = exportLottie({ ...doc, animations: doc.animations.map((a) => (a.id === anim.id ? { ...a, loop: "loop" as const } : a)) });
    const n = Math.round(anim.duration * doc.fps);
    const q = Math.floor(n / 4);
    const forward = [0, 1, 2, 3, q, q + 1, 2 * q + 1, 3 * q, n - 1];
    const mirrored = [...forward.slice(1).map((f) => 2 * n - f), n, n + 0.5, n + 1.5, 2 * n - 2.5];

    const dir = join(OUT, `pingpong-${c.id}`);
    mkdirSync(dir, { recursive: true });
    const manifest = { width: doc.width, height: doc.height, fps: doc.fps, samples: [...forward, ...mirrored], animationIds: [anim.id], activeAnimation: anim.id, stateMachines: 0 };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "lottie.json"), JSON.stringify(baked));
    writeFileSync(join(dir, "scene.lottie"), exportDotLottie(doc));

    const surface = CK.MakeSurface(doc.width, doc.height);
    const canvas = surface.getCanvas();
    const skottie = async (lottie: unknown, f: number) => {
      const sk = CK.MakeManagedAnimation(JSON.stringify(lottie));
      canvas.clear(CK.WHITE);
      sk.seekFrame(f);
      sk.render(canvas, CK.LTRBRect(0, 0, doc.width, doc.height));
      surface.flush();
      const img = surface.makeImageSnapshot();
      const png = Buffer.from(img.encodeToBytes());
      img.delete();
      sk.delete();
      return pixels(await loadImage(png), doc.width, doc.height);
    };
    const played = (player: string) => async (f: number) => pixels(await loadImage(join(dir, player, `f${f}.png`)), doc.width, doc.height);
    const ref = async (f: number) => pixels(await loadImage(await renderPng(doc, { time: f / doc.fps })), doc.width, doc.height);
    const score = async (frame: (f: number) => Promise<Uint8ClampedArray>, frames: number[]) => {
      const out: number[] = [];
      for (const f of frames) out.push(diff(await frame(f), await ref(f)).meanAbsDiff);
      return out;
    };
    const cells: string[] = [];
    for (const p of players) {
      const frame = p === "skottie" ? (f: number) => skottie(baked, f) : played(p);
      const has = p === "skottie" || existsSync(join(dir, p, `f${mirrored.at(-1)}.png`));
      cells.push(has ? cell(await score(frame, forward)) : "", has ? cell(await score(frame, mirrored)) : "");
    }
    cells.push(cell(await score((f) => skottie(control, f % n), mirrored)));
    const kb = (l: unknown) => (JSON.stringify(l).length / 1024).toFixed(1);
    console.log(`| ${c.id} | ${cells.join(" | ")} | ${kb(control)} / ${kb(baked)} |`);
    surface.delete();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
