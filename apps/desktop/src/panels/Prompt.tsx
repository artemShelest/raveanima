import { useCallback, useEffect, useRef, useState } from "react";
import type { AttemptTrace } from "@raveanima/agent";
import { editor, getUi } from "../store";
import { ATTEMPTS, ollama, RECOMMENDED_MODEL, sessionConfig, startPrompt, type PromptResult, type PromptRun } from "../prompt";
import { Icon } from "../icons";
import { accentError, INK_STYLE_LABELS, paintIssueLines, type InkPref } from "../ink-pref";
import { InkStyleSection, toneBlocks, useInkPref } from "./InkStyle";
import { VectorizeJob, VectorizeSettingsSection } from "./Vectorize";

const MODEL_KEY = "anima.promptModel";

type Models = { state: "loading" } | { state: "ready"; names: string[] } | { state: "error"; message: string };

interface Running {
  handle: PromptRun;
  started: number;
  attempts: AttemptTrace[];
}

interface Finished {
  result: PromptResult;
  ms: number;
  ink: InkPref;
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

function readModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

function rememberModel(name: string) {
  try {
    localStorage.setItem(MODEL_KEY, name);
  } catch {
    /* storage may be unavailable */
  }
}

function pickModel(names: string[], saved: string | null): string | undefined {
  if (saved && names.includes(saved)) return saved;
  return names.includes(RECOMMENDED_MODEL) ? RECOMMENDED_MODEL : names[0];
}

const REJECTED_GAP = { empty: "the plan drew nothing visible", unseen: "nothing the plan added shows in the frame" } as const;

function resultText({ result, ms, ink }: Finished): { text: string; error?: boolean } {
  switch (result.kind) {
    case "applied":
      return { text: `Applied ${result.commands} commands in ${seconds(ms)}. Undo reverts the whole prompt.` };
    case "rejected":
      if (result.paintIssues?.length) return { text: `Not applied after ${result.attempts} attempts: the plan kept painting outside ${INK_STYLE_LABELS[ink.style]}. Scene unchanged.`, error: true };
      if (result.inkGap) return { text: `Not applied after ${result.attempts} attempts: ${REJECTED_GAP[result.inkGap]}. Scene unchanged.`, error: true };
      if (result.outOfScope)
        return { text: `Not applied after ${result.attempts} attempts: the model kept changing layers outside the selection (${result.outOfScope.map((v) => v.name).join(", ")}). Scene unchanged.`, error: true };
      return { text: `Rejected after ${result.attempts} attempts, scene unchanged: ${result.reason}`, error: true };
    case "cancelled":
      return { text: "Cancelled, scene unchanged." };
    case "stale":
      return { text: "Not applied: the scene changed while the model was working. Run again.", error: true };
    case "error":
      return { text: result.message, error: true };
  }
}

function scopeText(ids: readonly string[]): string | null {
  if (!ids.length) return null;
  if (ids.length > 1) return `Only the ${ids.length} selected layers can change`;
  return `Only the selected layer "${editor.doc.nodes[ids[0]!]?.name ?? ids[0]}" can change`;
}

function runningText(run: Running, now: number): string {
  const last = run.attempts.at(-1);
  const status = `Attempt ${run.attempts.length + 1} of ${ATTEMPTS} · waiting for model · ${seconds(now - run.started)}`;
  return last?.error ? `${status}\nCorrecting: ${last.error.message}` : status;
}

export function PromptPanel() {
  const [open, setOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [models, setModels] = useState<Models>({ state: "loading" });
  const [saved, setSaved] = useState(readModel);
  const [text, setText] = useState("");
  const [run, setRun] = useState<Running | null>(null);
  const [ink, setInk] = useInkPref();
  const [finished, setFinished] = useState<Finished | null>(null);
  const [now, setNow] = useState(() => performance.now());

  const loads = useRef(0);
  const load = useCallback(async () => {
    const id = ++loads.current;
    setModels({ state: "loading" });
    try {
      const names = await ollama.models();
      if (id === loads.current) setModels({ state: "ready", names });
    } catch (e) {
      if (id === loads.current) setModels({ state: "error", message: (e as Error).message });
    }
  }, []);
  useEffect(() => void load(), [load]);

  const runRef = useRef<Running | null>(null);
  runRef.current = run;
  useEffect(() => () => runRef.current?.handle.cancel(), []);

  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(t);
  }, [run]);

  const names = models.state === "ready" ? models.names : [];
  const model = pickModel(names, saved);
  const ui = getUi();
  const canRun = !run && !ui.smPreview && !!model && !!text.trim() && !accentError(ink) && !toneBlocks(ink);
  const selection = editor.state.selection;
  const scope = run ? null : scopeText(selection);

  const start = () => {
    if (!canRun || !model) return;
    const started = performance.now();
    const sent = text.trim();
    const handle = startPrompt(editor, ollama, sessionConfig(model, selection.length ? [...selection] : undefined, ink), sent, (a) => setRun((r) => r && { ...r, attempts: [...r.attempts, a] }));
    setRun({ handle, started, attempts: [] });
    setNow(started);
    setFinished(null);
    void handle.done.then((result) => {
      setRun(null);
      setFinished({ result, ms: performance.now() - started, ink });
      if (result.kind === "applied") setText((t) => (t.trim() === sent ? "" : t));
    });
  };

  const modelsNote =
    models.state === "error" ? models.message : models.state === "ready" && !names.length ? `No models installed in Ollama. Pull one, for example "ollama pull ${RECOMMENDED_MODEL}".` : null;
  const done = finished && resultText(finished);
  const warnings = finished?.result.kind === "applied" ? finished.result.warnings : [];
  const paints = finished?.result.kind === "rejected" && finished.result.paintIssues?.length && finished.ink.style !== "auto" ? paintIssueLines(finished.result.paintIssues, finished.ink.style, finished.ink.accent) : [];

  return (
    <section className="prompt">
      <div className="h">
        Prompt
        <span className="spacer" />
        <button title="Experimental settings" className={settingsOpen && open ? "on" : ""} onClick={() => {
            setSettingsOpen(!(settingsOpen && open));
            setOpen(true);
          }}>
          <Icon name="adjust" />
        </button>
        <button title={open ? "Collapse" : "Expand"} onClick={() => setOpen(!open)} className={open ? "" : "flip"}>
          <Icon name="chevron" />
        </button>
      </div>
      {!open && <VectorizeJob className="prompt-body" />}
      {open && (
        <div className="prompt-body">
          {settingsOpen && <VectorizeSettingsSection />}
          <VectorizeJob />
          <div className="row">
            <select
              className="sel"
              aria-label="Model"
              value={model ?? ""}
              disabled={!!run || !names.length}
              onChange={(e) => {
                rememberModel(e.target.value);
                setSaved(e.target.value);
              }}
            >
              {models.state === "loading" && <option value="">Loading models</option>}
              {!names.length && models.state !== "loading" && <option value="">No model</option>}
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <button className="pill ghost" title="Reload models from Ollama" disabled={!!run || models.state === "loading"} onClick={() => void load()}>
              <Icon name="refresh" />
            </button>
          </div>
          {modelsNote && <p className="prompt-msg err">{modelsNote}</p>}
          <InkStyleSection pref={ink} onChange={setInk} disabled={!!run} />
          <textarea
            value={text}
            rows={4}
            placeholder="Describe a scene or a change, for example: make the cat wag its tail"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                start();
              }
            }}
          />
          <div className="row">
            <span className="prompt-hint">{run ? "Scene edits stop the run" : ui.smPreview ? "Stop the preview to run" : "Ctrl+Enter to run"}</span>
            {run ? (
              <button className="pill" onClick={() => run.handle.cancel()}>
                Cancel
              </button>
            ) : (
              <button className="pill ink" disabled={!canRun} onClick={start} title="Run (Ctrl+Enter)">
                <Icon name="sparkles" /> Run
              </button>
            )}
          </div>
          {scope && <p className="prompt-msg">{scope}</p>}
          {run && <p className="prompt-msg busy">{runningText(run, now)}</p>}
          {done && (
            <p className={`prompt-msg ${done.error ? "err" : ""}`} title={done.text}>
              {done.text}
            </p>
          )}
          {paints.length > 0 && <p className="prompt-msg err list">{paints.join("\n")}</p>}
          {warnings.length > 0 && (
            <p className="prompt-msg warn">
              Kept with {warnings.length} check warning{warnings.length > 1 ? "s" : ""}: {warnings.join("; ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
