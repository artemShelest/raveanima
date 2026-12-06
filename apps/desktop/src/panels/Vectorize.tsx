import { useEffect, useRef, useState } from "react";
import { USVG_MODELS, type VectorRuntimeCheck, type VectorRuntimeStatus } from "@raveanima/agent";
import { editor, getUi, refresh, setUi, toast } from "../store";
import { checkRuntime, readVectorizeSettings, saveVectorizeSettings, startVectorize, USVG_PORTS, type UsvgPort, type VectorizePhase, type VectorizeRun, type VectorizeSettings } from "../vectorize";

let settings = readVectorizeSettings();

function setSettings(patch: Partial<VectorizeSettings>) {
  settings = { ...settings, ...patch };
  saveVectorizeSettings(settings);
  refresh();
}

interface Job {
  imageId: string;
  phase: VectorizePhase;
  started: number;
  handle: VectorizeRun;
}

let job: Job | null = null;
let last: { imageId: string; text: string; error: boolean } | null = null;
let checking = false;

const PHASE_TEXT: Record<VectorizePhase, string> = { checking: "Checking runtime", preparing: "Preparing image", waiting: "Waiting for model" };

const STATUS_TEXT: Record<VectorRuntimeStatus, string> = {
  ok: "Ready: the runtime feeds the model one 2048 view.",
  tiled: "This Ollama tiles the input; vector output would be misplaced.",
  mismatch: "This Ollama preprocesses the input differently; vector output would be misplaced.",
  unsupported: "This Ollama cannot load the model. It needs the patched runtime.",
  missing: "The model is not installed in this Ollama.",
  "unknown-model": "This model is not a verified Unlimited-SVG model.",
  "wrong-digest": "The installed model is not the verified build (digest differs).",
  unreachable: "No Ollama answers on this port.",
  failed: "The self-test failed.",
};

// A toast without a timer stays up until the next toast, as the video export's progress.
const progress = (phase: VectorizePhase) => setUi({ toast: { text: `Vectorize: ${PHASE_TEXT[phase].toLowerCase()}`, id: 1 } });

function vectorize(imageId: string) {
  if (job) return;
  const started = performance.now();
  const handle = startVectorize(editor, imageId, settings, (phase) => {
    if (job) job = { ...job, phase };
    progress(phase);
  });
  job = { imageId, phase: "checking", started, handle };
  last = null;
  progress("checking");
  void handle.done.then((o) => {
    job = null;
    const s = Math.round((performance.now() - started) / 1000);
    if (o.kind === "applied") {
      const warn = o.applied.warnings.length ? ` with ${o.applied.warnings.length} import warnings` : "";
      toast(`Vectorized "${o.applied.name}" in ${s} s${warn}. The image is now its hidden reference.`);
    } else if (o.kind === "cancelled") {
      last = { imageId, text: "Cancelled, scene unchanged.", error: false };
      toast("Vectorize cancelled");
    } else if (o.kind === "stale") {
      last = { imageId, text: "Not applied: the scene changed while the model was working. Run again.", error: true };
      toast("Vectorize not applied: the scene changed", true);
    } else {
      last = { imageId, text: o.message, error: true };
      toast("Vectorize failed, scene unchanged", true);
    }
  });
}

function useTicker(active: boolean) {
  const [, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(t);
  }, [active]);
}

export function VectorizeImage({ id }: { id: string }) {
  const node = editor.doc.nodes[id];
  if (!settings.enabled || node?.type !== "image" || !/^data:[^,]*;base64,/i.test(node.src)) return null;
  const note = last?.imageId === id ? last : null;
  return (
    <>
      <div className="row">
        <button
          className="chip"
          disabled={!!job || checking || getUi().smPreview}
          title={`Trace this image into vector paths with Unlimited-SVG on 127.0.0.1:${settings.port} (experimental)`}
          onClick={() => vectorize(id)}
        >
          Vectorize
        </button>
      </div>
      {note && (
        <p className={`prompt-msg ${note.error ? "err" : ""}`} title={note.text} style={{ marginTop: 6 }}>
          {note.text}
        </p>
      )}
    </>
  );
}

export function VectorizeJob({ className }: { className?: string }) {
  useTicker(!!job);
  if (!job) return null;
  const name = editor.doc.nodes[job.imageId]?.name ?? job.imageId;
  const running = job;
  const row = (
    <div className="row">
      <span className="prompt-msg busy" style={{ flex: 1 }} title="Scene edits stop the run">
        Vectorize "{name}": {PHASE_TEXT[running.phase].toLowerCase()} · {Math.round((performance.now() - running.started) / 1000)} s
      </span>
      <button className="pill" onClick={() => running.handle.cancel()}>
        Cancel
      </button>
    </div>
  );
  return className ? <div className={className}>{row}</div> : row;
}

type CheckState = { state: "idle" } | { state: "checking" } | { state: "done"; check: VectorRuntimeCheck };

export function VectorizeSettingsSection() {
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const change = (patch: Partial<VectorizeSettings>) => {
    ctl.current?.abort();
    setCheck({ state: "idle" });
    setSettings(patch);
  };
  const runCheck = async () => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setCheck({ state: "checking" });
    checking = true;
    refresh();
    try {
      const result = await checkRuntime(settings, c.signal);
      if (!c.signal.aborted) setCheck({ state: "done", check: result });
    } catch (e) {
      if (!c.signal.aborted) setCheck({ state: "done", check: { status: "failed", message: (e as Error).message } });
    } finally {
      if (ctl.current === c) {
        checking = false;
        refresh();
      }
    }
  };
  const result = check.state === "done" ? check.check : null;
  return (
    <div className="usvg">
      <div className="row">
        <button className={`chip ${settings.enabled ? "on" : ""}`} title="Adds Vectorize to image layers in the inspector" onClick={() => change({ enabled: !settings.enabled })}>
          Vectorize images
        </button>
        <span className="prompt-hint">Experimental</span>
      </div>
      <p className="prompt-msg">Unlimited-SVG needs the patched Ollama runtime: docs/UNLIMITED_SVG.md</p>
      {settings.enabled && (
        <>
          <div className="row">
            <select className="sel" title="Ollama port on 127.0.0.1" value={settings.port} onChange={(e) => change({ port: Number(e.target.value) as UsvgPort })}>
              {USVG_PORTS.map((p) => (
                <option key={p} value={p}>
                  127.0.0.1:{p}
                </option>
              ))}
            </select>
            <button className="pill" disabled={check.state === "checking" || !!job} onClick={() => void runCheck()}>
              Check runtime
            </button>
          </div>
          <select className="sel" title="Verified Unlimited-SVG model" value={settings.model} onChange={(e) => change({ model: e.target.value })}>
            {Object.keys(USVG_MODELS).map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          {check.state === "checking" && <p className="prompt-msg busy">Checking runtime, the first run loads the model</p>}
          {result && (
            <p className={`prompt-msg ${result.status === "ok" ? "" : "err"}`} title={result.message}>
              {STATUS_TEXT[result.status]}
              {result.status === "failed" ? ` ${result.message}` : ""}
            </p>
          )}
        </>
      )}
    </div>
  );
}
