// Stage 6 probe: what dotlottie-web 0.83.2 does with a hand-written dotLottie v2 state machine equivalent to the owl's
// (examples/owl-interactive.anima), driven by real pointer events in headless Chrome. Plain JS like players.mjs.
//   npm ci --prefix experiments/stage6 && node experiments/stage6/sm-probe.mjs [--chrome /usr/bin/google-chrome]
// Then the product's own export of the owl under the same pointer events, each state's frame against the embed's
// render of that clip at the same time. Writes out/sm-probe/ and results/sm-probe.json.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { validateDotLottie } from "@dotlottie/dotlottie-js";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { chromium } from "playwright-core";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const OUT = join(HERE, "out", "sm-probe");
const { values: opts } = parseArgs({ options: { chrome: { type: "string", default: "/usr/bin/google-chrome" } } });
const W = 1080;
const H = 1350;
// Points from nodeBounds on the owl document: inside the Owl layer (head, body), inside the Owl group's bounding box
// but on sky, the moon, the first and second "Pine" layer, and the sky alone.
const AT = { head: [520, 415], body: [520, 778], owlBoxSky: [300, 210], moon: [820, 260], pine1: [67, 1010], pine2: [176, 1000], sky: [1, 1] };
const IDLE = "a443";
const ALERT = "a444";
const HOOT = "a445";

const bool = (inputName, compareTo, conditionType = "Equal") => ({ type: "Boolean", inputName, conditionType, compareTo });
const set = (inputName, value) => ({ type: "SetBoolean", inputName, value });
const state = (name, animation, loop, transitions, extra = {}) => ({ type: "PlaybackState", name, animation, loop, autoplay: true, transitions, ...extra });
const go = (toState, ...guards) => ({ type: "Transition", toState, guards });

// The owl machine: "any → Hoot" expanded into every other state; exitTime 1 on Hoot as a boolean its OnComplete sets.
function owlMachine({ tween } = {}) {
  const toAlert = tween ? { type: "Tweened", toState: "Alert", duration: tween, easing: [0, 0, 1, 1], guards: [bool("hover", true)] } : go("Alert", bool("hover", true));
  return {
    initial: "Idle",
    inputs: [
      { type: "Boolean", name: "hover", value: false },
      { type: "Event", name: "hoot" },
      { type: "Boolean", name: "Hoot done", value: false },
    ],
    states: [
      state("Idle", IDLE, true, [toAlert, go("Hoot", { type: "Event", inputName: "hoot" })]),
      state("Alert", ALERT, false, [go("Idle", bool("hover", false)), go("Hoot", { type: "Event", inputName: "hoot" })]),
      state("Hoot", HOOT, false, [go("Alert", bool("Hoot done", true), bool("hover", true)), go("Idle", bool("Hoot done", true), bool("hover", false))], {
        entryActions: [set("Hoot done", false)],
      }),
    ],
    interactions: [
      { type: "PointerEnter", layerName: "Owl", actions: [set("hover", true)] },
      { type: "PointerExit", layerName: "Owl", actions: [set("hover", false)] },
      { type: "Click", layerName: "Owl", actions: [{ type: "Fire", inputName: "hoot" }] },
      { type: "OnComplete", stateName: "Hoot", actions: [set("Hoot done", true)] },
    ],
  };
}

// One idle state; PointerDown on each named layer counts into its own numeric input.
const TARGETS = ["Owl", "Head", "Body", "Moon", "Pine", "Sky", "Background"];
const layersMachine = (move) => ({
  initial: "Idle",
  inputs: TARGETS.map((name) => ({ type: "Numeric", name, value: 0 })),
  states: [state("Idle", IDLE, true, [])],
  interactions: [
    ...TARGETS.map((name) => ({ type: "PointerDown", layerName: name, actions: [{ type: "Increment", inputName: name }] })),
    ...(move ? [{ type: "PointerMove", actions: [] }] : []),
  ],
});

// Guards driven through the input API: Numeric, Boolean NotEqual, Event; and the PlaybackState modes.
const guardsMachine = () => ({
  initial: "A",
  inputs: [
    { type: "Numeric", name: "n", value: 0 },
    { type: "Boolean", name: "b", value: true },
    { type: "Event", name: "e" },
  ],
  states: [
    state("A", IDLE, true, [go("B", { type: "Numeric", inputName: "n", conditionType: "GreaterThan", compareTo: 2 })]),
    state("B", ALERT, true, [go("C", { type: "Event", inputName: "e" }), go("A", { type: "Numeric", inputName: "n", conditionType: "LessThanOrEqual", compareTo: 2 })], { mode: "Bounce" }),
    state("C", HOOT, true, [go("A", bool("b", true, "NotEqual"))], { mode: "Reverse", speed: 2 }),
  ],
  interactions: [
    { type: "Click", actions: [{ type: "Toggle", inputName: "b" }] },
    { type: "PointerDown", actions: [{ type: "SetNumeric", inputName: "n", value: 0 }] },
  ],
});

// exitTime 0 with no conditions maps to a guardless transition: A → B → C in one step, as the runtime chains them?
const chainMachine = () => ({
  initial: "A",
  inputs: [],
  states: [state("A", IDLE, true, [go("B")]), state("B", ALERT, false, [go("C")]), state("C", HOOT, false, [])],
  interactions: [],
});

// exitTime 1 from Hoot to itself: the runtime replays the play-once clip each time it ends.
const selfMachine = () => ({
  initial: "Idle",
  inputs: [{ type: "Event", name: "hoot" }, { type: "Boolean", name: "Hoot done", value: false }],
  states: [
    state("Idle", IDLE, true, [go("Hoot", { type: "Event", inputName: "hoot" })]),
    state("Hoot", HOOT, false, [go("Hoot", bool("Hoot done", true))], { entryActions: [set("Hoot done", false)] }),
  ],
  interactions: [{ type: "OnComplete", stateName: "Hoot", actions: [set("Hoot done", true)] }],
});

function build() {
  mkdirSync(OUT, { recursive: true });
  const base = join(OUT, "product.lottie");
  execFileSync(process.execPath, [join(ROOT, "packages/headless/dist/anima.js"), "export", join(ROOT, "examples/owl-interactive.anima"), base], { stdio: "pipe" });
  // The product export's clips and images; its state machine, if any, is replaced.
  const files = Object.fromEntries(Object.entries(unzipSync(readFileSync(base))).filter(([name]) => !name.startsWith("s/")));
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  const variant = (name, sm, { initial = false } = {}) => {
    const m = { ...manifest, stateMachines: [{ id: "owl", name: "Owl" }], initial: { animation: manifest.initial.animation, ...(initial ? { stateMachine: "owl" } : {}) } };
    const bytes = zipSync({ ...files, "manifest.json": strToU8(JSON.stringify(m)), "s/owl.json": strToU8(JSON.stringify(sm)) }, { level: 9 });
    writeFileSync(join(OUT, `${name}.lottie`), bytes);
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify(sm, null, 1));
    return bytes;
  };
  const built = {
    product: readFileSync(base),
    owl: variant("owl", owlMachine()),
    autostart: variant("autostart", owlMachine(), { initial: true }),
    tween: variant("tween", owlMachine({ tween: 2 })),
    layers: variant("layers", layersMachine(false)),
    "layers-move": variant("layers-move", layersMachine(true)),
    guards: variant("guards", guardsMachine()),
    chain: variant("chain", chainMachine()),
    self: variant("self", selfMachine()),
  };
  execFileSync(process.execPath, [join(ROOT, "packages/headless/dist/anima.js"), "export", join(ROOT, "examples/owl-interactive.anima"), join(OUT, "embed.html")], { stdio: "pipe" });
  return built;
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".lottie": "application/zip" };

function page(query) {
  const src = `/out/sm-probe/${query.get("file")}.lottie`;
  const smId = query.get("sm");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}</style></head><body>
<canvas id="c" width="${W}" height="${H}" style="width:${W}px;height:${H}px"></canvas><canvas id="r" width="${W}" height="${H}" style="display:none"></canvas><script type="module">
import { DotLottie } from "/node_modules/@lottiefiles/dotlottie-web/dist/index.js";
DotLottie.setWasmUrl("/node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm");
window.log = [];
const p = new DotLottie({ canvas: document.getElementById("c"), src: "${src}", ${smId ? `stateMachineId: "${smId}",` : ""} animationId: ${JSON.stringify(query.get("animation") ?? undefined)}, autoplay: ${query.get("autoplay") === "1"}, loop: ${query.get("loop") === "1"}, renderConfig: { devicePixelRatio: 1, autoResize: false } });
window.p = p;
for (const t of ["stateMachineStart", "stateMachineTransition", "stateMachineStateEntered", "stateMachineError", "stateMachineInputFired", "stateMachineBooleanInputValueChange", "stateMachineNumericInputValueChange", "complete"])
  p.addEventListener(t, (e) => window.log.push({ t: Math.round(performance.now()), type: t, ...Object.fromEntries(Object.entries(e).filter(([k]) => k !== "type")) }));
p.addEventListener("load", () => (window.ready = true));
p.addEventListener("loadError", (e) => (window.failed = String(e.error)));
// A second, paused player for reference frames of one clip.
window.reference = (animationId, frame) => new Promise((resolve) => {
  const r = new DotLottie({ canvas: document.getElementById("r"), src: "${src}", animationId, autoplay: false, loop: false, renderConfig: { devicePixelRatio: 1, autoResize: false } });
  r.addEventListener("load", () => { r.setFrame(frame); const px = new Uint8ClampedArray(r.buffer); r.destroy(); resolve(px); });
});
window.snapshot = () => new Uint8ClampedArray(p.buffer);
window.mean = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / ((a.length / 4) * 3); };
</script></body></html>`;
}

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/view") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(page(url.searchParams));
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

async function open(browser, base, query) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/view?${new URLSearchParams(query)}`, { timeout: 180000 });
  await page.waitForFunction("window.ready === true || !!window.failed", null, { timeout: 180000 });
  const status = () =>
    page.evaluate(() => ({
      running: p.isStateMachineRunning,
      state: p.isStateMachineRunning ? p.stateMachineGetCurrentState() : null,
      animation: p.activeAnimationId,
      loop: p.loop,
      mode: p.mode,
      playing: p.isPlaying,
      frame: Math.round(p.currentFrame * 10) / 10,
      hover: p.isStateMachineRunning ? (p.stateMachineGetBooleanInput("hover") ?? null) : null,
    }));
  const close = async () => {
    const log = await page.evaluate(() => window.log);
    await ctx.close();
    return { log, errors };
  };
  return { page, status, close };
}

const wait = (page, ms) => page.waitForTimeout(ms);

// The owl machine under real pointer events, the embed probe's sequence plus a hover on the Owl's empty bounding box.
async function owl(browser, base, file, query = {}) {
  const { page, status, close } = await open(browser, base, { file, sm: "owl", ...query });
  const steps = { initial: await status(), listeners: await page.evaluate(() => p.stateMachineGetListeners()) };
  await page.mouse.move(...AT.sky);
  await page.mouse.move(...AT.owlBoxSky, { steps: 10 });
  await wait(page, 500);
  steps.owlBoxSky = await status();
  await page.mouse.move(...AT.body, { steps: 10 });
  await wait(page, 500);
  steps.hover = await status();
  await page.mouse.down();
  await page.mouse.up();
  await wait(page, 200);
  steps.click = await status();
  await wait(page, 1200);
  steps.afterHoot = await status();
  await page.mouse.down();
  await page.mouse.up();
  await wait(page, 200);
  steps.secondClick = await status();
  await wait(page, 400);
  steps.secondClickLater = await status();
  await wait(page, 1000);
  steps.afterSecondHoot = await status();
  await page.mouse.move(...AT.sky, { steps: 10 });
  await wait(page, 300);
  steps.leave = await status();
  await wait(page, 7000);
  steps.idleLater = await status();
  return { steps, ...(await close()) };
}

async function autostart(browser, base) {
  const { page, status, close } = await open(browser, base, { file: "autostart", autoplay: "1", loop: "1" });
  const steps = { initial: await status() };
  await page.mouse.move(...AT.body, { steps: 10 });
  await wait(page, 500);
  steps.hover = await status();
  return { steps, ...(await close()) };
}

// Idle → Alert as a 2 s Tweened transition: state, clip and frame over time, and the canvas against each clip's own frame.
async function tween(browser, base) {
  const { page, status, close } = await open(browser, base, { file: "tween", sm: "owl" });
  await wait(page, 300);
  const samples = [];
  await page.mouse.move(...AT.sky);
  await page.mouse.move(...AT.body, { steps: 5 });
  const t0 = Date.now();
  for (const at of [30, 150, 300, 1000, 2300]) {
    await wait(page, Math.max(0, at - (Date.now() - t0)));
    const s = await status();
    const px = await page.evaluate(async ({ frame, idle, alert }) => {
      const now = snapshot();
      return { idleSameFrame: mean(now, await reference(idle, frame)), alertSameFrame: mean(now, await reference(alert, frame)), alertStart: mean(now, await reference(alert, 0)) };
    }, { frame: s.frame, idle: IDLE, alert: ALERT });
    samples.push({ ms: Date.now() - t0, ...s, meanDiff: px });
  }
  return { samples, ...(await close()) };
}

async function layers(browser, base, file) {
  const { page, close } = await open(browser, base, { file, sm: "owl" });
  const listeners = await page.evaluate(() => p.stateMachineGetListeners());
  const hits = {};
  for (const [where, xy] of Object.entries(AT)) {
    const before = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, p.stateMachineGetNumericInput(n)])), TARGETS);
    await page.mouse.move(...xy);
    await page.mouse.down();
    await page.mouse.up();
    await wait(page, 100);
    const after = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, p.stateMachineGetNumericInput(n)])), TARGETS);
    hits[where] = TARGETS.filter((n) => after[n] !== before[n]);
  }
  return { listeners, hits, ...(await close()) };
}

async function guards(browser, base) {
  const { page, status, close } = await open(browser, base, { file: "guards", sm: "owl" });
  const steps = [];
  const step = async (label, fn) => {
    if (fn) await page.evaluate(fn);
    await wait(page, 400);
    const s = await status();
    const later = (await wait(page, 300), await status());
    const inputs = await page.evaluate(() => ({ n: p.stateMachineGetNumericInput("n"), b: p.stateMachineGetBooleanInput("b"), speed: p.speed }));
    steps.push({ label, state: s.state, animation: s.animation, loop: s.loop, mode: s.mode, frames: [s.frame, later.frame], ...inputs });
  };
  await step("initial");
  await step("n = 2", "p.stateMachineSetNumericInput('n', 2)");
  await step("n = 3", "p.stateMachineSetNumericInput('n', 3)");
  await step("fire e", "p.stateMachineFireEvent('e')");
  await step("b = true", "p.stateMachineSetBooleanInput('b', true)");
  await step("b = false", "p.stateMachineSetBooleanInput('b', false)");
  await page.mouse.click(...AT.sky);
  await step("click anywhere: Toggle b, SetNumeric n 0");
  return { steps, ...(await close()) };
}

async function chain(browser, base) {
  const { page, status, close } = await open(browser, base, { file: "chain", sm: "owl" });
  const start = await status();
  await wait(page, 300);
  const later = await status();
  return { start: start.state, later: later.state, ...(await close()) };
}

// States and frames every 150 ms for 3 s after firing hoot, and how often Hoot was entered.
async function selfTransition(browser, base) {
  const { page, status, close } = await open(browser, base, { file: "self", sm: "owl" });
  await page.evaluate(() => p.stateMachineFireEvent("hoot"));
  const samples = [];
  for (let i = 0; i < 20; i++) {
    await wait(page, 150);
    const s = await status();
    samples.push(`${s.state} ${s.frame}`);
  }
  const out = await close();
  return { samples, hootEntries: out.log.filter((e) => e.type === "stateMachineStateEntered" && e.state === "Hoot").length, ...out };
}

// The HTML embed on the same points: its listener is on the Owl group, hit-tested per shape.
async function embed(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${base}/out/sm-probe/embed.html`);
  await page.waitForFunction("!!document.querySelector('anima-player')?.machine");
  const state = () => page.evaluate(() => document.querySelector("anima-player").state);
  await page.mouse.move(...AT.owlBoxSky);
  await wait(page, 300);
  const owlBoxSky = await state();
  await page.mouse.move(...AT.body);
  await wait(page, 300);
  const body = await state();
  await ctx.close();
  return { owlBoxSky, body };
}

// The stage 4 metric: mean absolute RGB difference out of 255, and the share of pixels off by more than 32.
async function compare(a, b) {
  const px = async (png) => {
    const c = createCanvas(W, H);
    c.getContext("2d").drawImage(await loadImage(png), 0, 0);
    return c.getContext("2d").getImageData(0, 0, W, H).data;
  };
  const [x, y] = [await px(a), await px(b)];
  let sum = 0;
  let off = 0;
  for (let i = 0; i < x.length; i += 4) {
    const d = [0, 1, 2].map((c) => Math.abs(x[i + c] - y[i + c]));
    sum += d[0] + d[1] + d[2];
    if (Math.max(...d) > 32) off++;
  }
  return { mean: Math.round((sum / ((x.length / 4) * 3)) * 1000) / 1000, offPct: Math.round((off / (x.length / 4)) * 10000) / 100 };
}

// The product's .lottie with the machine its manifest names, and the embed, under the same pointer sequence. At each
// step dotlottie-web is paused for a screenshot and a second embed, its machine off, renders that clip at that time.
async function product(browser, base) {
  const smId = JSON.parse(strFromU8(unzipSync(readFileSync(join(OUT, "product.lottie")))["manifest.json"])).initial.stateMachine;
  const { page, status, close } = await open(browser, base, { file: "product", sm: smId });
  const embedPage = async (ready) => {
    const pg = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    await pg.goto(`${base}/out/sm-probe/embed.html`);
    await pg.waitForFunction(ready);
    return pg;
  };
  const ref = await embedPage("!!document.querySelector('anima-player')?.doc");
  const live = await embedPage("!!document.querySelector('anima-player')?.machine");
  const clip = { x: 0, y: 0, width: W, height: H };
  const steps = [];
  const embedAt = async (animation, frame) => {
    await ref.evaluate(
      async ([animation, t]) => {
        const el = document.querySelector("anima-player");
        el.setAttribute("state-machine", "none");
        el.setAttribute("animation", animation);
        el.pause();
        el.currentTime = t;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      },
      [animation, frame / 60],
    );
    return ref.screenshot({ clip });
  };
  const shot = async (label) => {
    await page.evaluate(() => p.pause());
    const s = { ...(await status()), frame: await page.evaluate(() => p.currentFrame) };
    const lottie = await page.screenshot({ clip });
    await page.evaluate(() => p.play());
    const embedState = await live.evaluate(() => document.querySelector("anima-player").state);
    steps.push({ label, state: s.state, embedState, animation: s.animation, frame: s.frame, ...(await compare(lottie, await embedAt(s.animation, s.frame))) });
  };
  const both = (fn) => Promise.all([fn(page), fn(live)]);
  await both((pg) => pg.mouse.move(...AT.sky));
  await wait(page, 300);
  await shot("initial");
  await both((pg) => pg.mouse.move(...AT.body, { steps: 10 }));
  await wait(page, 800);
  await shot("hover");
  await both(async (pg) => {
    await pg.mouse.down();
    await pg.mouse.up();
  });
  await wait(page, 300);
  await shot("click");
  await wait(page, 1200);
  await shot("after the hoot");
  await both(async (pg) => {
    await pg.mouse.down();
    await pg.mouse.up();
  });
  await wait(page, 300);
  await shot("second click");
  await wait(page, 1200);
  await shot("after the second hoot");
  await both((pg) => pg.mouse.move(...AT.sky, { steps: 10 }));
  await wait(page, 1000);
  await shot("leave");
  const out = await close();
  // The same clips and frames, set exactly, without a machine: what the renderers differ by on their own.
  for (const step of steps) {
    const alone = await open(browser, base, { file: "product", animation: step.animation });
    await alone.page.evaluate(async (f) => {
      p.setFrame(f);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, step.frame);
    step.clipAlone = await compare(await alone.page.screenshot({ clip }), await embedAt(step.animation, step.frame));
    await alone.close();
  }
  return { stateMachineId: smId, steps, ...out };
}

async function main() {
  const built = build();
  const validation = {};
  for (const [name, bytes] of Object.entries(built)) {
    const { success, error } = await validateDotLottie(bytes);
    validation[name] = success ? "valid" : String(error).slice(0, 400);
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: opts.chrome, args: ["--disable-gpu"] });
  const run = {
    chrome: browser.version(),
    validation,
    owl: await owl(browser, base, "owl"),
    autostart: await autostart(browser, base),
    tween: await tween(browser, base),
    layers: await layers(browser, base, "layers"),
    layersWithPointerMove: await layers(browser, base, "layers-move"),
    guards: await guards(browser, base),
    chain: await chain(browser, base),
    selfTransition: await selfTransition(browser, base),
    embed: await embed(browser, base),
    product: await product(browser, base),
  };
  await browser.close();
  server.close();
  writeFileSync(join(HERE, "results", "sm-probe.json"), JSON.stringify(run, null, 2));
  console.log(JSON.stringify(run, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
