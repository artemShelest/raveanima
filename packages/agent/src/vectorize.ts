import { extractSvg, sanitizeSvg, vetSvg, type Prep, type SvgVetStats, type ViewBox } from "@raveanima/core";
import { ProjectorLoadError, type GenerateResult, type ModelOptions, type OllamaClient } from "./ollama.js";
import { prepareUnlimitedSvg, USVG_PAD, USVG_SIZE, type RgbaImage } from "./usvg-prep.js";

export type VectorClient = Pick<OllamaClient, "version" | "tags" | "generate">;
export type PngEncoder = (img: RgbaImage) => Uint8Array | Promise<Uint8Array>;

export interface UsvgModel {
  digest: string;
  /** Prompt tokens of `USVG_PROMPT` plus one single 2048 view; a tiling runtime reports more. */
  promptTokens: number;
}

export const USVG_DEFAULT_MODEL = "hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0";

export const USVG_MODELS: Readonly<Record<string, Readonly<UsvgModel>>> = Object.freeze({
  [USVG_DEFAULT_MODEL]: Object.freeze({ digest: "0a23981b32bedc7f47497bd835c8d6a5f0c6cc3d3a56d030aa2aa14783631a05", promptTokens: 1060 }),
});

// As OLLAMA_OPTIONS and the prompt in experiments/stage4/unlimited_svg.py.
export const USVG_PROMPT = " SVG:";
export const USVG_OPTIONS: ModelOptions = { temperature: 0, num_ctx: 32768, num_predict: 30000, seed: 0 };

const DOCS = "See docs/UNLIMITED_SVG.md.";
const FALLBACK = "Nothing was imported; use direct reconstruction instead.";
const MAX_DETAIL = 400;

export type VectorRuntimeStatus = "ok" | "unreachable" | "unknown-model" | "missing" | "wrong-digest" | "unsupported" | "failed" | "tiled" | "mismatch";

export interface VectorRuntimeCheck {
  status: VectorRuntimeStatus;
  message: string;
  version?: string;
  digest?: string;
  promptTokens?: number;
  expectedTokens?: number;
}

export type UsvgPrepare = (rgba: RgbaImage) => ReturnType<typeof prepareUnlimitedSvg> | Promise<ReturnType<typeof prepareUnlimitedSvg>>;

export interface VectorizeOptions {
  encodePng: PngEncoder;
  signal?: AbortSignal;
  /** Default `prepareUnlimitedSvg`; the desktop runs it in a worker. */
  prepare?: UsvgPrepare;
}

export interface VectorizeResult {
  svg: string;
  viewBox: ViewBox;
  prep: Prep;
  stats: Omit<GenerateResult, "response"> & { vet: SvgVetStats };
}

// Model and runtime text ends up in CLI, MCP and agent context: bound it.
const clip = (s: string) => (s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL)}...` : s);
const messageOf = (err: unknown) => clip(err instanceof Error ? err.message : String(err));

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function probeImage(): RgbaImage {
  const data = new Uint8ClampedArray(USVG_SIZE * USVG_SIZE * 4).fill(USVG_PAD);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width: USVG_SIZE, height: USVG_SIZE, data };
}

async function generate(client: VectorClient, model: string, image: RgbaImage, num_predict: number, { encodePng, signal }: VectorizeOptions) {
  const png = toBase64(await encodePng(image));
  try {
    return await client.generate({ model, prompt: USVG_PROMPT, images: [png], options: { ...USVG_OPTIONS, num_predict } }, signal);
  } catch (err) {
    if (err instanceof ProjectorLoadError) throw new ProjectorLoadError(`${messageOf(err)} Unlimited-SVG needs the patched runtime. ${DOCS}`);
    throw err;
  }
}

function tokenStatus(got: number | undefined, want: number): "ok" | "tiled" | "mismatch" {
  if (got === want) return "ok";
  return got !== undefined && got > want ? "tiled" : "mismatch";
}

const tokenMessage = (got: number | undefined, want: number) =>
  `The runtime fed the model ${got ?? "an unknown number of"} prompt tokens, not the single 2048 view's ${want}: it tiles the image or preprocesses it differently, so geometry would be wrong. Serve the patched runtime. ${DOCS}`;

type ModelCheck = VectorRuntimeCheck & { expected?: UsvgModel };

async function modelCheck(client: VectorClient, model: string, signal?: AbortSignal): Promise<ModelCheck> {
  const expected = Object.hasOwn(USVG_MODELS, model) ? USVG_MODELS[model] : undefined;
  if (!expected) return { status: "unknown-model", message: `"${clip(model)}" is not a verified Unlimited-SVG model; verified: ${Object.keys(USVG_MODELS).join(", ")}. ${DOCS}` };
  const tag = (await client.tags(signal)).find((t) => t.name === model);
  if (!tag) return { status: "missing", message: `"${model}" is not installed in this Ollama. Pull it into the patched runtime's store. ${DOCS}`, expected };
  if (tag.digest !== expected.digest) {
    const digest = clip(tag.digest);
    return { status: "wrong-digest", digest, expected, message: `"${model}" has digest ${digest}, not the verified ${expected.digest}. ${DOCS}` };
  }
  return { status: "ok", digest: tag.digest, expected, message: "" };
}

export async function checkVectorRuntime(client: VectorClient, model: string, opts: VectorizeOptions): Promise<VectorRuntimeCheck> {
  let version: string;
  let check: ModelCheck;
  try {
    version = await client.version(opts.signal);
    check = await modelCheck(client, model, opts.signal);
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    return { status: "unreachable", message: messageOf(err) };
  }
  const { expected, ...found } = check;
  if (found.status !== "ok" || !expected) return { ...found, version };
  let res: GenerateResult;
  try {
    res = await generate(client, model, probeImage(), 1, opts);
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    return { ...found, version, status: err instanceof ProjectorLoadError ? "unsupported" : "failed", message: messageOf(err) };
  }
  const status = tokenStatus(res.promptTokens, expected.promptTokens);
  const message = status === "ok" ? `Single 2048 view (${res.promptTokens} prompt tokens).` : tokenMessage(res.promptTokens, expected.promptTokens);
  return { ...found, version, status, message, promptTokens: res.promptTokens, expectedTokens: expected.promptTokens };
}

/** `checkVectorRuntime`, throwing unless the status is ok: every vectorize runs it before decoding. */
export async function requireVectorRuntime(client: VectorClient, model: string, opts: VectorizeOptions): Promise<VectorRuntimeCheck> {
  const check = await checkVectorRuntime(client, model, opts);
  if (check.status !== "ok") throw new Error(`${check.message} Nothing was imported.`);
  return check;
}

function vetted(svg: string, what: string): SvgVetStats {
  const vet = vetSvg(svg);
  if (!vet.ok) throw new Error(`The model's ${what} was rejected: ${clip(vet.errors.join("; "))}.`);
  return vet.stats;
}

async function vectorize(client: VectorClient, model: string, rgba: RgbaImage, opts: VectorizeOptions): Promise<VectorizeResult> {
  const { expected, ...check } = await modelCheck(client, model, opts.signal);
  if (check.status !== "ok" || !expected) throw new Error(check.message);
  const { image, prep } = await (opts.prepare ?? prepareUnlimitedSvg)(rgba);
  const { response, ...stats } = await generate(client, model, image, USVG_OPTIONS.num_predict, opts);
  if (stats.doneReason === "length") throw new Error(`The model's SVG was cut off at ${USVG_OPTIONS.num_predict} tokens.`);
  if (stats.promptTokens !== expected.promptTokens) throw new Error(tokenMessage(stats.promptTokens, expected.promptTokens));
  const raw = extractSvg(response);
  if (!raw) throw new Error("The model's reply has no complete <svg> element.");
  vetted(raw, "SVG");
  const { svg, viewBox } = sanitizeSvg(raw, prep);
  return { svg, viewBox, prep, stats: { ...stats, vet: vetted(svg, "sanitized SVG") } };
}

export async function vectorizeReference(client: VectorClient, model: string, rgba: RgbaImage, opts: VectorizeOptions): Promise<VectorizeResult> {
  try {
    return await vectorize(client, model, rgba, opts);
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new Error(`${messageOf(err)} ${FALLBACK}`, { cause: err });
  }
}
