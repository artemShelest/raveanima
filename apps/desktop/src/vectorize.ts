import { checkImageHeader, checkVectorRuntime, OllamaClient, requireVectorRuntime, USVG_DEFAULT_MODEL, vectorizeReference, type VectorRuntimeCheck } from "@raveanima/agent";
import { nodeBounds, worldMatrix, type AnimaDocument, type Bounds, type Editor, type Mat, type ViewBox } from "@raveanima/core";
import { sceneGuard } from "./sceneGuard";
import { dataUrlBytes, decodeImage, encodePng, prepareInWorker } from "./usvg-image";

// tauri.conf.json connect-src allows exactly these two ports.
export const USVG_PORTS = [11435, 11434] as const;
export type UsvgPort = (typeof USVG_PORTS)[number];

export interface VectorizeSettings {
  enabled: boolean;
  port: UsvgPort;
  model: string;
}

const SETTINGS_KEY = "anima.vectorize";
const DEFAULTS: VectorizeSettings = { enabled: false, port: 11435, model: USVG_DEFAULT_MODEL };
// import.svg keeps the viewBox aspect; a stretched image box is matched with a group scale beyond this.
const STRETCH_TOLERANCE_PX = 0.5;

export function readVectorizeSettings(): VectorizeSettings {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof VectorizeSettings, unknown>>;
    return {
      enabled: s.enabled === true,
      port: USVG_PORTS.find((p) => p === s.port) ?? DEFAULTS.port,
      model: typeof s.model === "string" && s.model ? s.model : DEFAULTS.model,
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveVectorizeSettings(s: VectorizeSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage may be unavailable */
  }
}

const clientFor = (s: VectorizeSettings) => new OllamaClient(`http://127.0.0.1:${s.port}`);

export function checkRuntime(s: VectorizeSettings, signal?: AbortSignal): Promise<VectorRuntimeCheck> {
  return checkVectorRuntime(clientFor(s), s.model, { encodePng, signal });
}

const axisAligned = (m: Mat) => Math.abs(m[1]) < 1e-9 * Math.abs(m[0]) && Math.abs(m[2]) < 1e-9 * Math.abs(m[3]) && m[0] > 0 && m[3] > 0;

/** World box of an image node; refuses boxes the vector group could not cover exactly. */
export function imageBox(doc: AnimaDocument, id: string): Bounds {
  const node = doc.nodes[id];
  if (node?.type !== "image") throw new Error("Select an image layer to vectorize.");
  if (!axisAligned(worldMatrix(doc, id)) || (node.parent && !axisAligned(worldMatrix(doc, node.parent)))) {
    throw new Error(`"${node.name}" or a group around it is rotated, skewed or flipped. Reset rotation and keep scales positive, then vectorize.`);
  }
  return nodeBounds(doc, id)!;
}

export const vectorName = (layer: string) => layer.replace(/\.(png|jpe?g|webp)$/i, "").replace(/ reference$/, "") || "Vector";

export interface Applied {
  id: string;
  name: string;
  warnings: string[];
}

/**
 * One undo step: the image becomes the hidden `<name> reference` and the vector group lands on its box, directly
 * above it in the same parent.
 */
export function applyVector(ed: Editor, imageId: string, svg: string, viewBox: ViewBox): Applied {
  const doc = ed.doc;
  const box = imageBox(doc, imageId);
  const image = doc.nodes[imageId]!;
  const name = vectorName(image.name);
  const parent = image.parent ?? null;
  const siblings = parent ? (doc.nodes[parent] as { children: string[] }).children : doc.root;
  const index = siblings.indexOf(imageId);
  const historyKey = `vectorize-${imageId}-${Date.now()}`;
  const run = <R>(command: string, params: unknown) => ed.execute<R>(command, params, { historyKey });
  return ed.atomic(() => {
    run("node.update", { id: imageId, props: { visible: false, name: `${name} reference` } });
    const res = run<{ id: string; warnings: string[] }>("import.svg", { svg, name, width: box.width, x: box.x, y: box.y });
    const placed = (box.width * viewBox[3]) / viewBox[2];
    if (Math.abs(placed - box.height) > STRETCH_TOLERANCE_PX) {
      const s = box.height / placed;
      run("node.update", { id: res.id, props: { transform: { scaleY: s, y: box.y * (1 - s) } } });
    }
    if (parent) run("node.reparent", { id: res.id, parent, index: index + 1 });
    else run("node.reorder", { id: res.id, to: index + 1 });
    return { id: res.id, name, warnings: res.warnings };
  });
}

export type VectorizePhase = "checking" | "preparing" | "waiting";

export type VectorizeOutcome =
  | { kind: "applied"; applied: Applied }
  | { kind: "cancelled" }
  | { kind: "stale" }
  | { kind: "error"; message: string };

export interface VectorizeRun {
  cancel(): void;
  done: Promise<VectorizeOutcome>;
}

/** Self-test, decode, vectorize; applies only if the document did not change meanwhile. */
export function startVectorize(ed: Editor, imageId: string, s: VectorizeSettings, onPhase: (p: VectorizePhase) => void): VectorizeRun {
  const ctl = new AbortController();
  const guard = sceneGuard(ed, () => ctl.abort());
  const work = async (): Promise<VectorizeOutcome> => {
    const image = ed.doc.nodes[imageId];
    if (image?.type !== "image") throw new Error("Select an image layer to vectorize.");
    imageBox(ed.doc, imageId);
    const bytes = dataUrlBytes(image.src);
    checkImageHeader(bytes);
    guard.arm();
    const client = clientFor(s);
    onPhase("checking");
    await requireVectorRuntime(client, s.model, { encodePng, signal: ctl.signal });
    onPhase("preparing");
    const rgba = await decodeImage(bytes);
    const toWorker = prepareInWorker(ctl.signal);
    const res = await vectorizeReference(client, s.model, rgba, {
      encodePng,
      signal: ctl.signal,
      prepare: async (img) => {
        const out = await toWorker(img);
        onPhase("waiting");
        return out;
      },
    });
    guard.disarm();
    if (guard.isStale()) return { kind: "stale" };
    guard.dispose();
    return { kind: "applied", applied: applyVector(ed, imageId, res.svg, res.viewBox) };
  };
  const done = work()
    .catch((err: unknown): VectorizeOutcome => {
      if (guard.isStale()) return { kind: "stale" };
      if (ctl.signal.aborted) return { kind: "cancelled" };
      return { kind: "error", message: err instanceof Error ? err.message : String(err) };
    })
    .finally(guard.dispose);
  return { cancel: () => ctl.abort(), done };
}
