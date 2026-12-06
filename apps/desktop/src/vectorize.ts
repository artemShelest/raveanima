import {
  checkImageHeader, checkVectorRuntime, dataUrlBytes, OllamaClient, requireVectorRuntime, USVG_DEFAULT_MODEL, USVG_MODELS, vectorizeNodeSteps, vectorizeReference, vectorizeTarget,
  type VectorRuntimeCheck,
} from "@raveanima/agent";
import type { Editor } from "@raveanima/core";
import { sceneGuard } from "./sceneGuard";
import { decodeImage, encodePng, prepareInWorker } from "./usvg-image";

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

export function readVectorizeSettings(): VectorizeSettings {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof VectorizeSettings, unknown>>;
    return {
      enabled: s.enabled === true,
      port: USVG_PORTS.find((p) => p === s.port) ?? DEFAULTS.port,
      model: typeof s.model === "string" && Object.hasOwn(USVG_MODELS, s.model) ? s.model : DEFAULTS.model,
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

export interface Applied {
  id: string;
  name: string;
  warnings: string[];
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

export function startVectorize(ed: Editor, imageId: string, s: VectorizeSettings, onPhase: (p: VectorizePhase) => void): VectorizeRun {
  const ctl = new AbortController();
  const guard = sceneGuard(ed, () => ctl.abort());
  const work = async (): Promise<VectorizeOutcome> => {
    const bytes = dataUrlBytes(vectorizeTarget(ed.doc, imageId).image.src);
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
    const { target, steps } = vectorizeNodeSteps(ed.doc, imageId, res.svg);
    const [, imported] = ed.batch(steps) as [unknown, { id: string; warnings: string[] }];
    return { kind: "applied", applied: { id: imported.id, name: target.name, warnings: imported.warnings } };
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
