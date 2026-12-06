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

export const USVG_MODELS: Readonly<Record<string, UsvgModel>> = {
  [USVG_DEFAULT_MODEL]: { digest: "0a23981b32bedc7f47497bd835c8d6a5f0c6cc3d3a56d030aa2aa14783631a05", promptTokens: 1060 },
};

// As OLLAMA_OPTIONS and the prompt in experiments/stage4/unlimited_svg.py.
export const USVG_PROMPT = " SVG:";
export const USVG_OPTIONS: ModelOptions = { temperature: 0, num_ctx: 32768, num_predict: 30000, seed: 0 };

const DOCS = "See docs/UNLIMITED_SVG.md.";
const FALLBACK = "Nothing was imported; use direct reconstruction instead.";

export type VectorRuntimeStatus = "ok" | "unreachable" | "unknown-model" | "missing" | "wrong-digest" | "unsupported" | "tiled" | "mismatch";

export interface VectorRuntimeCheck {
  status: VectorRuntimeStatus;
  message: string;
  version?: string;
  digest?: string;
  promptTokens?: number;
  expectedTokens?: number;
}

export interface VectorizeOptions {
  encodePng: PngEncoder;
  signal?: AbortSignal;
}

export interface VectorizeResult {
  svg: string;
  viewBox: ViewBox;
  prep: Prep;
  stats: Omit<GenerateResult, "response"> & { vet: SvgVetStats };
}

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
  return client.generate({ model, prompt: USVG_PROMPT, images: [png], options: { ...USVG_OPTIONS, num_predict } }, signal);
}

function tokenStatus(got: number | undefined, want: number): "ok" | "tiled" | "mismatch" {
  if (got === want) return "ok";
  return got !== undefined && got > want ? "tiled" : "mismatch";
}

const tokenMessage = (got: number | undefined, want: number) =>
  `The runtime fed the model ${got ?? "an unknown number of"} prompt tokens, not the single 2048 view's ${want}: it tiles the image or preprocesses it differently, so geometry would be wrong. Serve the patched runtime. ${DOCS}`;

async function modelCheck(client: VectorClient, model: string): Promise<VectorRuntimeCheck & { expected?: UsvgModel }> {
  const expected = Object.hasOwn(USVG_MODELS, model) ? USVG_MODELS[model] : undefined;
  if (!expected) return { status: "unknown-model", message: `"${model}" is not a verified Unlimited-SVG model; verified: ${Object.keys(USVG_MODELS).join(", ")}. ${DOCS}` };
  const tag = (await client.tags()).find((t) => t.name === model);
  if (!tag) return { status: "missing", message: `"${model}" is not installed in this Ollama. Pull it into the patched runtime's store. ${DOCS}`, expected };
  if (tag.digest !== expected.digest) {
    return { status: "wrong-digest", digest: tag.digest, expected, message: `"${model}" has digest ${tag.digest}, not the verified ${expected.digest}. ${DOCS}` };
  }
  return { status: "ok", digest: tag.digest, expected, message: "" };
}

export async function checkVectorRuntime(client: VectorClient, model: string, opts: VectorizeOptions): Promise<VectorRuntimeCheck> {
  let version: string;
  try {
    version = await client.version();
  } catch (err) {
    return { status: "unreachable", message: err instanceof Error ? err.message : String(err) };
  }
  const { expected, ...check } = await modelCheck(client, model);
  if (check.status !== "ok" || !expected) return { ...check, version };
  let res: GenerateResult;
  try {
    res = await generate(client, model, probeImage(), 1, opts);
  } catch (err) {
    if (err instanceof ProjectorLoadError) return { ...check, version, status: "unsupported", message: err.message };
    throw err;
  }
  const status = tokenStatus(res.promptTokens, expected.promptTokens);
  const message = status === "ok" ? `Single 2048 view (${res.promptTokens} prompt tokens).` : tokenMessage(res.promptTokens, expected.promptTokens);
  return { ...check, version, status, message, promptTokens: res.promptTokens, expectedTokens: expected.promptTokens };
}

function vetted(svg: string, what: string): SvgVetStats {
  const vet = vetSvg(svg);
  if (!vet.ok) throw new Error(`The model's ${what} was rejected: ${vet.errors.join("; ")}. ${FALLBACK}`);
  return vet.stats;
}

export async function vectorizeReference(client: VectorClient, model: string, rgba: RgbaImage, opts: VectorizeOptions): Promise<VectorizeResult> {
  const { expected, ...check } = await modelCheck(client, model);
  if (check.status !== "ok" || !expected) throw new Error(`${check.message} ${FALLBACK}`);
  const { image, prep } = prepareUnlimitedSvg(rgba);
  const { response, ...stats } = await generate(client, model, image, USVG_OPTIONS.num_predict, opts);
  if (stats.doneReason === "length") throw new Error(`The model's SVG was cut off at ${USVG_OPTIONS.num_predict} tokens. ${FALLBACK}`);
  if (stats.promptTokens !== expected.promptTokens) throw new Error(`${tokenMessage(stats.promptTokens, expected.promptTokens)} ${FALLBACK}`);
  const raw = extractSvg(response);
  if (!raw) throw new Error(`The model's reply has no complete <svg> element. ${FALLBACK}`);
  vetted(raw, "SVG");
  const { svg, viewBox } = sanitizeSvg(raw, prep);
  return { svg, viewBox, prep, stats: { ...stats, vet: vetted(svg, "sanitized SVG") } };
}
