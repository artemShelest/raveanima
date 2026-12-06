// Stage 6, step 2: check the dotLottie export and render every export at the sampled frames with independent players.
// Plain JS on purpose: its dependencies live in this directory's own node_modules, which the root typecheck
// (experiments/**/*.ts) must not need. Run after export.ts:
//   npm ci --prefix experiments/stage6 && node experiments/stage6/players.mjs [--chrome /usr/bin/google-chrome]
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DotLottie, getManifest, validateDotLottie } from "@dotlottie/dotlottie-js";
import { chromium } from "playwright-core";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "out");
const require = createRequire(import.meta.url);
const { values: opts } = parseArgs({ options: { chrome: { type: "string", default: "/usr/bin/google-chrome" }, only: { type: "string" }, players: { type: "string" } } });
const runs = (player) => !opts.players || opts.players.split(",").includes(player);

const scenes = opts.only ? opts.only.split(",") : JSON.parse(readFileSync(join(OUT, "scenes.json"), "utf8"));
const manifestOf = (id) => JSON.parse(readFileSync(join(OUT, id, "manifest.json"), "utf8"));

// The Lottie Animation Community schema (lottie-spec 1.0.x): errors and unknown-property warnings, counted by message.
function validateLottie(id) {
  const { Ajv2020 } = require("ajv/dist/2020");
  const { LottieValidator, get_schema_path } = require("@lottie-animation-community/lottie-specs/src/validator-node.js");
  const validator = new LottieValidator(Ajv2020, JSON.parse(readFileSync(get_schema_path(), "utf8")));
  const issues = validator.validate(JSON.parse(readFileSync(join(OUT, id, "lottie.json"), "utf8")));
  const counts = {};
  for (const e of issues) counts[`${e.type}: ${e.message}`] = (counts[`${e.type}: ${e.message}`] ?? 0) + 1;
  return { errors: issues.filter((e) => e.type === "error").length, warnings: issues.filter((e) => e.type !== "error").length, counts };
}

// The product's .lottie through dotlottie-js: its validator, the manifest as written, each animation read back.
async function readDotLottie(id) {
  const bytes = new Uint8Array(readFileSync(join(OUT, id, "scene.lottie")));
  const { success, error } = await validateDotLottie(bytes);
  const manifest = await getManifest(bytes);
  const d = await new DotLottie().fromArrayBuffer(bytes.buffer);
  const frames = {};
  for (const a of d.animations) frames[a.id] = (await a.toJSON()).op;
  return { valid: success, ...(error ? { error } : {}), version: manifest?.version, initial: manifest?.initial?.animation, frames };
}

async function skottie(id) {
  const CK = await require("canvaskit-wasm/bin/full/canvaskit.js")();
  const m = manifestOf(id);
  const anim = CK.MakeManagedAnimation(readFileSync(join(OUT, id, "lottie.json"), "utf8"));
  if (!anim) throw new Error(`${id}: Skottie refused the Lottie file`);
  const surface = CK.MakeSurface(m.width, m.height);
  const canvas = surface.getCanvas();
  mkdirSync(join(OUT, id, "skottie"), { recursive: true });
  for (const f of m.samples) {
    canvas.clear(CK.WHITE);
    anim.seekFrame(f);
    anim.render(canvas, CK.LTRBRect(0, 0, m.width, m.height));
    surface.flush();
    const img = surface.makeImageSnapshot();
    writeFileSync(join(OUT, id, "skottie", `f${f}.png`), img.encodeToBytes());
    img.delete();
  }
  surface.delete();
  anim.delete();
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".lottie": "application/zip" };

function page(kind, id, query) {
  const m = manifestOf(id);
  const size = `width:${m.width}px;height:${m.height}px`;
  const head = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}</style></head><body>`;
  if (kind === "lottie-web")
    return `${head}<div id="c" style="${size}"></div><script src="/node_modules/lottie-web/build/player/lottie.min.js"></script><script>
window.anim = lottie.loadAnimation({ container: document.getElementById("c"), renderer: "svg", loop: false, autoplay: false, path: "/out/${id}/lottie.json" });
anim.addEventListener("DOMLoaded", () => (window.ready = true));
window.seek = async (f) => { anim.goToAndStop(f, true); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
</script></body></html>`;
  return `${head}<canvas id="c" width="${m.width}" height="${m.height}" style="${size}"></canvas><script type="module">
import { DotLottie } from "/node_modules/@lottiefiles/dotlottie-web/dist/index.js";
DotLottie.setWasmUrl("/node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm");
const json = ${JSON.stringify(query.get("json"))};
const src = json ? "/out/${id}/lottie-" + json + ".json" : "/out/${id}/scene.lottie";
const p = new DotLottie({ canvas: document.getElementById("c"), src, animationId: ${JSON.stringify(query.get("animation") ?? undefined)}, autoplay: false, loop: false, renderConfig: { devicePixelRatio: 1, autoResize: false } });
p.addEventListener("load", () => ((window.active = p.activeAnimationId), (window.ready = true)));
p.addEventListener("loadError", (e) => (window.failed = String(e.error)));
window.seek = async (f) => { p.setFrame(f); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
</script></body></html>`;
}

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const view = url.pathname.match(/^\/view\/(lottie-web|dotlottie)\/([\w-]+)$/);
    if (view) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(page(view[1], view[2], url.searchParams));
    }
    const file = normalize(join(HERE, decodeURIComponent(url.pathname)));
    if (!file.startsWith(HERE + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// Each player: open, wait until loaded, then seek(f) and screenshot the artboard.
const CHROME_PLAYERS = {
  "lottie-web": {
    url: (id) => `/view/lottie-web/${id}`,
    ready: "window.ready === true",
    seek: (page, f) => page.evaluate((f) => window.seek(f), f),
  },
  dotlottie: {
    url: (id) => `/view/dotlottie/${id}`,
    ready: "window.ready === true || !!window.failed",
    seek: (page, f) => page.evaluate((f) => window.seek(f), f),
  },
  "smil-flipbook": {
    url: (id) => `/out/${id}/flipbook.svg`,
    ready: "!!document.documentElement && typeof document.documentElement.pauseAnimations === 'function'",
    // Mid-frame, off the discrete boundaries.
    seek: (page, f, fps) =>
      page.evaluate(
        async ([t]) => {
          const svg = document.documentElement;
          svg.pauseAnimations();
          svg.setCurrentTime(t);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        },
        [(f + 0.5) / fps],
      ),
  },
  "html-embed": {
    url: (id) => `/out/${id}/embed.html`,
    ready: "!!document.querySelector('anima-player')?.doc",
    seek: (page, f, fps) =>
      page.evaluate(
        async ([t]) => {
          const el = document.querySelector("anima-player");
          // A state machine drives the player instead of the clock; compare the active animation instead.
          if (el.machine) el.setAttribute("state-machine", "none");
          el.pause();
          el.currentTime = t;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        },
        [f / fps],
      ),
  },
};

// Real pointer events on the HTML embed's running state machine: the state after hovering the artboard's centre,
// clicking it, and leaving and waiting out the clip.
async function stateMachineProbe(browser, base, id) {
  const m = manifestOf(id);
  if (!m.stateMachines) return null;
  const ctx = await browser.newContext({ viewport: { width: m.width, height: m.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${base}/out/${id}/embed.html`);
  await page.waitForFunction("!!document.querySelector('anima-player')?.machine");
  const state = () => page.evaluate(() => document.querySelector("anima-player").state);
  const settle = (ms) => page.waitForTimeout(ms);
  const steps = { initial: await state() };
  await page.mouse.move(m.width / 2, m.height / 2);
  await settle(500);
  steps.hover = await state();
  await page.mouse.down();
  await page.mouse.up();
  await settle(200);
  steps.click = await state();
  await page.mouse.move(1, 1);
  await settle(2000);
  steps.leave = await state();
  await ctx.close();
  return steps;
}

async function chromeRenders(browser, base, id) {
  const m = manifestOf(id);
  const errors = {};
  for (const [name, player] of Object.entries(CHROME_PLAYERS).filter(([name]) => runs(name))) {
    const ctx = await browser.newContext({ viewport: { width: m.width, height: m.height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const logs = [];
    page.on("pageerror", (e) => logs.push(String(e)));
    try {
      await page.goto(base + player.url(id), { timeout: 180000 });
      await page.waitForFunction(player.ready, null, { timeout: 180000 });
      const failed = await page.evaluate(() => window.failed ?? null);
      if (failed) throw new Error(failed);
      mkdirSync(join(OUT, id, name), { recursive: true });
      for (const f of m.samples) {
        await player.seek(page, f, m.fps);
        await page.screenshot({ path: join(OUT, id, name, `f${f}.png`), clip: { x: 0, y: 0, width: m.width, height: m.height } });
      }
    } catch (e) {
      errors[name] = String(e).split("\n")[0];
    }
    if (logs.length) errors[`${name} page errors`] = logs.slice(0, 3);
    await ctx.close();
  }
  return errors;
}

// dotlottie-web on the .lottie: the animation it opens with, then each clip loaded by id and the clip's own Lottie JSON,
// each at 0, the quarter points and the last frame of that clip, into dotlottie-clip/<clip>/ and dotlottie-json/<clip>/.
async function dotLottieClips(browser, base, id) {
  const m = manifestOf(id);
  const open = async (query, dir, samples) => {
    const ctx = await browser.newContext({ viewport: { width: m.width, height: m.height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${base}/view/dotlottie/${id}?${query}`, { timeout: 180000 });
    await page.waitForFunction(CHROME_PLAYERS.dotlottie.ready, null, { timeout: 180000 });
    const { failed, active } = await page.evaluate(() => ({ failed: window.failed ?? null, active: window.active }));
    if (failed) throw new Error(failed);
    if (samples.length) mkdirSync(join(OUT, id, dir), { recursive: true });
    for (const f of samples) {
      await page.evaluate((f) => window.seek(f), f);
      await page.screenshot({ path: join(OUT, id, dir, `f${f}.png`), clip: { x: 0, y: 0, width: m.width, height: m.height } });
    }
    await ctx.close();
    return active;
  };
  const clips = {};
  for (const { id: clip, frames } of m.dotLottie?.clips ?? []) {
    const samples = [...new Set([0, Math.floor(frames / 4), Math.floor(frames / 2), Math.floor((3 * frames) / 4), frames - 1])];
    const loaded = await open(`animation=${clip}`, join("dotlottie-clip", clip), samples);
    await open(`json=${clip}`, join("dotlottie-json", clip), samples);
    clips[clip] = { loaded, samples };
  }
  return { opensWith: await open("", "", []), clips };
}

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: opts.chrome, args: ["--disable-gpu"] });
  const run = { chrome: browser.version(), players: {}, lottieSpec: {}, stateMachine: {}, dotLottie: {} };
  for (const id of scenes) {
    run.lottieSpec[id] = validateLottie(id);
    const sm = await stateMachineProbe(browser, base, id);
    if (sm) run.stateMachine[id] = sm;
    if (runs("dotlottie")) run.dotLottie[id] = { ...(await readDotLottie(id)), ...(await dotLottieClips(browser, base, id)) };
    const errors = {};
    try {
      if (runs("skottie")) await skottie(id);
    } catch (e) {
      errors.skottie = String(e);
    }
    Object.assign(errors, await chromeRenders(browser, base, id));
    run.players[id] = errors;
    console.log(id, Object.keys(errors).length ? errors : "ok");
  }
  if (!opts.players) writeFileSync(join(OUT, "players.json"), JSON.stringify(run, null, 2));
  await browser.close();
  server.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
